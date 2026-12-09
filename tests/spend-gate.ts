import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { assert } from "chai";
import { createHash } from "node:crypto";
import type { SpendGate } from "../target/types/spend_gate";

const sha256 = (text: string) => Array.from(createHash("sha256").update(text).digest());

describe("spend-gate", () => {
  const envProvider = anchor.AnchorProvider.env();
  const provider = new anchor.AnchorProvider(envProvider.connection, envProvider.wallet, {
    commitment: "confirmed",
    confirmTransactionInitialTimeout: 180_000,
  });
  anchor.setProvider(provider);
  const program = anchor.workspace.SpendGate as Program<SpendGate>;
  const owner = provider.wallet as anchor.Wallet;
  const agent = anchor.web3.Keypair.generate();

  const [policyPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("policy"), owner.publicKey.toBuffer(), agent.publicKey.toBuffer()],
    program.programId,
  );

  const receiptPda = (index: number) =>
    anchor.web3.PublicKey.findProgramAddressSync(
      [
        Buffer.from("receipt"),
        policyPda.toBuffer(),
        new anchor.BN(index).toArrayLike(Buffer, "le", 8),
      ],
      program.programId,
    )[0];

  async function record(
    amountCents: number,
    evidenceCount: number,
    ownerApproved: boolean,
    evidenceConflict = false,
    duplicateEvidence = false,
  ) {
    const policy = await program.account.policy.fetch(policyPda);
    const index = policy.receiptCount.toNumber();
    await program.methods
      .recordVerdict(
        new anchor.BN(amountCents),
        evidenceCount,
        new anchor.BN(62_860_000), // SOL $62.86 in micro-USD (CoinGecko, 2026-12-09)
        sha256("solana"),
        sha256(`receipt-${index}`),
        ownerApproved,
        evidenceConflict,
        duplicateEvidence,
      )
      .accountsPartial({ payer: owner.publicKey, policy: policyPda, receipt: receiptPda(index) })
      .rpc();
    return program.account.receipt.fetch(receiptPda(index));
  }

  it("initializes a policy with cumulative budget accounting", async () => {
    await program.methods
      .initializePolicy(new anchor.BN(10_000), 2, true) // $100.00, min 2 evidence
      .accountsPartial({ owner: owner.publicKey, agent: agent.publicKey, policy: policyPda })
      .rpc();
    const policy = await program.account.policy.fetch(policyPda);
    assert.equal(policy.budgetCents.toNumber(), 10_000);
    assert.equal(policy.spentCents.toNumber(), 0);
    assert.equal(policy.minEvidence, 2);
    assert.isTrue(policy.requireOwnerApproval);
  });

  it("ALLOWs an approved spend and advances spent_cents", async () => {
    const receipt = await record(3143, 2, true); // 0.5 SOL at $62.86
    assert.equal(receipt.verdict, 0); // ALLOW
    assert.equal(receipt.reason, 0); // OK
    assert.isFalse(receipt.paymentExecuted);
    const policy = await program.account.policy.fetch(policyPda);
    assert.equal(policy.spentCents.toNumber(), 3143);
  });

  it("REVIEWs insufficient evidence and missing owner approval", async () => {
    const thin = await record(1000, 1, true);
    assert.equal(thin.verdict, 1); // REVIEW
    assert.equal(thin.reason, 1); // INSUFFICIENT_EVIDENCE

    const unapproved = await record(1000, 3, false);
    assert.equal(unapproved.verdict, 1);
    assert.equal(unapproved.reason, 3); // OWNER_APPROVAL_REQUIRED

    const policy = await program.account.policy.fetch(policyPda);
    assert.equal(policy.spentCents.toNumber(), 3143, "REVIEW must not advance spent");
  });

  it("REVIEWs conflicting and duplicate evidence", async () => {
    const conflict = await record(1000, 2, true, true, false);
    assert.equal(conflict.verdict, 1);
    assert.equal(conflict.reason, 4); // CONFLICTING_EVIDENCE

    const duplicate = await record(1000, 2, true, false, true);
    assert.equal(duplicate.verdict, 1);
    assert.equal(duplicate.reason, 5); // DUPLICATE_EVIDENCE_ID
  });

  it("BLOCKs cumulative split payments that breach the budget", async () => {
    await record(3143, 2, true);
    await record(3143, 2, true); // spent now 9429 of 10000
    const blocked = await record(3143, 2, true);
    assert.equal(blocked.verdict, 2); // BLOCK
    assert.equal(blocked.reason, 2); // BUDGET_EXCEEDED_CUMULATIVE
    assert.isFalse(blocked.paymentExecuted);
    const policy = await program.account.policy.fetch(policyPda);
    assert.equal(policy.spentCents.toNumber(), 9429);
    assert.equal(policy.receiptCount.toNumber(), 7);
  });
});
