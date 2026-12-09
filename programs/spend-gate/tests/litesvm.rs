//! In-process execution tests via LiteSVM.
//!
//! The sandbox blocks UDP, so solana-test-validator's TPU path cannot
//! receive transactions here. LiteSVM executes the compiled program
//! in-process instead — same bytecode, same account model, real
//! instruction execution and state transitions.

use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use litesvm::LiteSVM;
use solana_sdk::{
    instruction::Instruction,
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    transaction::Transaction,
};
use spend_gate::{accounts, instruction, Policy, Receipt};

const PROGRAM_SO: &[u8] = include_bytes!("../../../target/deploy/spend_gate.so");

fn setup() -> (LiteSVM, Keypair, Keypair, Pubkey) {
    let mut svm = LiteSVM::new();
    svm.add_program(spend_gate::ID, PROGRAM_SO);
    let owner = Keypair::new();
    let agent = Keypair::new();
    svm.airdrop(&owner.pubkey(), 10_000_000_000).unwrap();
    let (policy, _) = Pubkey::find_program_address(
        &[b"policy", owner.pubkey().as_ref(), agent.pubkey().as_ref()],
        &spend_gate::ID,
    );
    (svm, owner, agent, policy)
}

fn send(svm: &mut LiteSVM, payer: &Keypair, ix: Instruction) {
    let tx = Transaction::new_signed_with_payer(
        &[ix],
        Some(&payer.pubkey()),
        &[payer],
        svm.latest_blockhash(),
    );
    let result = svm.send_transaction(tx);
    assert!(result.is_ok(), "tx failed: {:?}", result.err());
}

fn fetch_policy(svm: &LiteSVM, policy: &Pubkey) -> Policy {
    let account = svm.get_account(policy).expect("policy account");
    Policy::try_deserialize(&mut account.data.as_slice()).expect("deserialize policy")
}

fn fetch_receipt(svm: &LiteSVM, policy: &Pubkey, index: u64) -> Receipt {
    let (receipt, _) = Pubkey::find_program_address(
        &[b"receipt", policy.as_ref(), &index.to_le_bytes()],
        &spend_gate::ID,
    );
    let account = svm.get_account(&receipt).expect("receipt account");
    Receipt::try_deserialize(&mut account.data.as_slice()).expect("deserialize receipt")
}

fn record(
    svm: &mut LiteSVM,
    owner: &Keypair,
    policy: &Pubkey,
    amount_cents: u64,
    evidence_count: u8,
    owner_approved: bool,
    evidence_conflict: bool,
    duplicate_evidence: bool,
) -> Receipt {
    let index = fetch_policy(svm, policy).receipt_count;
    let (receipt, _) = Pubkey::find_program_address(
        &[b"receipt", policy.as_ref(), &index.to_le_bytes()],
        &spend_gate::ID,
    );
    let ix = Instruction {
        program_id: spend_gate::ID,
        accounts: accounts::RecordVerdict {
            payer: owner.pubkey(),
            policy: *policy,
            receipt,
            system_program: solana_sdk::system_program::ID,
        }
        .to_account_metas(None),
        data: instruction::RecordVerdict {
            amount_cents,
            evidence_count,
            price_micro_usd: 62_860_000, // SOL $62.86, CoinGecko 2026-12-09
            token_hash: [7u8; 32],
            receipt_hash: [9u8; 32],
            owner_approved,
            evidence_conflict,
            duplicate_evidence,
        }
        .data(),
    };
    send(svm, owner, ix);
    fetch_receipt(svm, policy, index)
}

#[test]
fn gate_lifecycle() {
    let (mut svm, owner, agent, policy) = setup();

    // Initialize: $100.00 cumulative budget, min 2 evidence, approval required.
    let ix = Instruction {
        program_id: spend_gate::ID,
        accounts: accounts::InitializePolicy {
            owner: owner.pubkey(),
            agent: agent.pubkey(),
            policy,
            system_program: solana_sdk::system_program::ID,
        }
        .to_account_metas(None),
        data: instruction::InitializePolicy {
            budget_cents: 10_000,
            min_evidence: 2,
            require_owner_approval: true,
        }
        .data(),
    };
    send(&mut svm, &owner, ix);
    let p = fetch_policy(&svm, &policy);
    assert_eq!(p.budget_cents, 10_000);
    assert_eq!(p.spent_cents, 0);
    assert_eq!(p.min_evidence, 2);

    // ALLOW: 0.5 SOL at $62.86 = 3143 cents, 2 evidence, approved.
    let r = record(&mut svm, &owner, &policy, 3143, 2, true, false, false);
    assert_eq!(r.verdict, spend_gate::VERDICT_ALLOW);
    assert_eq!(r.reason, spend_gate::REASON_OK);
    assert!(!r.payment_executed);
    assert_eq!(fetch_policy(&svm, &policy).spent_cents, 3143);

    // REVIEW: insufficient evidence.
    let r = record(&mut svm, &owner, &policy, 1000, 1, true, false, false);
    assert_eq!(r.verdict, spend_gate::VERDICT_REVIEW);
    assert_eq!(r.reason, spend_gate::REASON_INSUFFICIENT_EVIDENCE);

    // REVIEW: owner approval missing.
    let r = record(&mut svm, &owner, &policy, 1000, 3, false, false, false);
    assert_eq!(r.verdict, spend_gate::VERDICT_REVIEW);
    assert_eq!(r.reason, spend_gate::REASON_OWNER_APPROVAL_REQUIRED);

    // REVIEW: conflicting evidence.
    let r = record(&mut svm, &owner, &policy, 1000, 2, true, true, false);
    assert_eq!(r.verdict, spend_gate::VERDICT_REVIEW);
    assert_eq!(r.reason, spend_gate::REASON_CONFLICTING_EVIDENCE);

    // REVIEW: duplicate evidence ID.
    let r = record(&mut svm, &owner, &policy, 1000, 2, true, false, true);
    assert_eq!(r.verdict, spend_gate::VERDICT_REVIEW);
    assert_eq!(r.reason, spend_gate::REASON_DUPLICATE_EVIDENCE_ID);

    // REVIEWs must not advance spent.
    assert_eq!(fetch_policy(&svm, &policy).spent_cents, 3143);

    // Split payments: two more ALLOWs (9429 spent), fourth BLOCKs.
    let r = record(&mut svm, &owner, &policy, 3143, 2, true, false, false);
    assert_eq!(r.verdict, spend_gate::VERDICT_ALLOW);
    let r = record(&mut svm, &owner, &policy, 3143, 2, true, false, false);
    assert_eq!(r.verdict, spend_gate::VERDICT_ALLOW);
    let r = record(&mut svm, &owner, &policy, 3143, 2, true, false, false);
    assert_eq!(r.verdict, spend_gate::VERDICT_BLOCK);
    assert_eq!(r.reason, spend_gate::REASON_BUDGET_EXCEEDED_CUMULATIVE);
    assert!(!r.payment_executed);

    let p = fetch_policy(&svm, &policy);
    assert_eq!(p.spent_cents, 9429);
    assert_eq!(p.receipt_count, 8);
}
