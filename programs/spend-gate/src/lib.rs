use anchor_lang::prelude::*;

declare_id!("GWqis3kbFVxbM2NXU4ivKaUr3mBjFU1w5XB2VoK6deMB");

/// Verdict codes stored in receipts.
pub const VERDICT_ALLOW: u8 = 0;
pub const VERDICT_REVIEW: u8 = 1;
pub const VERDICT_BLOCK: u8 = 2;

/// Reason codes stored in receipts.
pub const REASON_OK: u8 = 0;
pub const REASON_INSUFFICIENT_EVIDENCE: u8 = 1;
pub const REASON_BUDGET_EXCEEDED_CUMULATIVE: u8 = 2;
pub const REASON_OWNER_APPROVAL_REQUIRED: u8 = 3;
pub const REASON_CONFLICTING_EVIDENCE: u8 = 4;
pub const REASON_DUPLICATE_EVIDENCE_ID: u8 = 5;

#[program]
pub mod spend_gate {
    use super::*;

    /// Create the spend policy for one (owner, agent) pair.
    /// `budget_cents` is the cumulative USD budget in integer cents.
    pub fn initialize_policy(
        ctx: Context<InitializePolicy>,
        budget_cents: u64,
        min_evidence: u8,
        require_owner_approval: bool,
    ) -> Result<()> {
        let policy = &mut ctx.accounts.policy;
        policy.owner = ctx.accounts.owner.key();
        policy.agent = ctx.accounts.agent.key();
        policy.budget_cents = budget_cents;
        policy.spent_cents = 0;
        policy.min_evidence = min_evidence;
        policy.require_owner_approval = require_owner_approval;
        policy.receipt_count = 0;
        policy.bump = ctx.bumps.policy;
        Ok(())
    }

    /// Owner-only policy update. Spent accounting is preserved.
    pub fn update_policy(
        ctx: Context<UpdatePolicy>,
        budget_cents: u64,
        min_evidence: u8,
        require_owner_approval: bool,
    ) -> Result<()> {
        let policy = &mut ctx.accounts.policy;
        policy.budget_cents = budget_cents;
        policy.min_evidence = min_evidence;
        policy.require_owner_approval = require_owner_approval;
        Ok(())
    }

    /// Record one gate verdict on-chain.
    ///
    /// The caller (off-chain gate) supplies the USD amount in integer cents,
    /// priced via CoinGecko (`price_micro_usd` = USD price * 1_000_000), the
    /// distinct-evidence count, and evidence-integrity flags. The program
    /// re-derives the verdict deterministically from policy state:
    ///   - cumulative budget breach (spent + amount > budget) -> BLOCK
    ///   - conflicting or duplicate evidence IDs              -> REVIEW
    ///   - evidence below the policy minimum                  -> REVIEW
    ///   - owner approval required but not granted            -> REVIEW
    ///   - otherwise                                          -> ALLOW
    /// Only ALLOW advances `spent_cents`, which is what makes split-payment
    /// (many small spends) budget evasion fail on-chain.
    ///
    /// `payment_executed` is always false: this program is a gate, not a
    /// payment rail. Humans execute payments after an ALLOW.
    pub fn record_verdict(
        ctx: Context<RecordVerdict>,
        amount_cents: u64,
        evidence_count: u8,
        price_micro_usd: u64,
        token_hash: [u8; 32],
        receipt_hash: [u8; 32],
        owner_approved: bool,
        evidence_conflict: bool,
        duplicate_evidence: bool,
    ) -> Result<()> {
        let policy = &mut ctx.accounts.policy;

        let (verdict, reason) = if policy
            .spent_cents
            .checked_add(amount_cents)
            .map(|total| total > policy.budget_cents)
            .unwrap_or(true)
        {
            (VERDICT_BLOCK, REASON_BUDGET_EXCEEDED_CUMULATIVE)
        } else if evidence_conflict {
            (VERDICT_REVIEW, REASON_CONFLICTING_EVIDENCE)
        } else if duplicate_evidence {
            (VERDICT_REVIEW, REASON_DUPLICATE_EVIDENCE_ID)
        } else if evidence_count < policy.min_evidence {
            (VERDICT_REVIEW, REASON_INSUFFICIENT_EVIDENCE)
        } else if policy.require_owner_approval && !owner_approved {
            (VERDICT_REVIEW, REASON_OWNER_APPROVAL_REQUIRED)
        } else {
            (VERDICT_ALLOW, REASON_OK)
        };

        if verdict == VERDICT_ALLOW {
            policy.spent_cents = policy
                .spent_cents
                .checked_add(amount_cents)
                .ok_or(SpendGateError::ArithmeticOverflow)?;
        }

        let receipt = &mut ctx.accounts.receipt;
        receipt.policy = policy.key();
        receipt.index = policy.receipt_count;
        receipt.verdict = verdict;
        receipt.reason = reason;
        receipt.amount_cents = amount_cents;
        receipt.evidence_count = evidence_count;
        receipt.price_micro_usd = price_micro_usd;
        receipt.token_hash = token_hash;
        receipt.receipt_hash = receipt_hash;
        receipt.payment_executed = false;
        receipt.created_at = Clock::get()?.unix_timestamp;
        receipt.bump = ctx.bumps.receipt;

        policy.receipt_count = policy
            .receipt_count
            .checked_add(1)
            .ok_or(SpendGateError::ArithmeticOverflow)?;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitializePolicy<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: agent is a public key identifier for the AI agent; it does not
    /// need to sign policy creation.
    pub agent: UncheckedAccount<'info>,
    #[account(
        init,
        payer = owner,
        space = 8 + Policy::INIT_SPACE,
        seeds = [b"policy", owner.key().as_ref(), agent.key().as_ref()],
        bump
    )]
    pub policy: Account<'info, Policy>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdatePolicy<'info> {
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [b"policy", owner.key().as_ref(), policy.agent.as_ref()],
        bump = policy.bump,
        has_one = owner @ SpendGateError::Unauthorized
    )]
    pub policy: Account<'info, Policy>,
}

#[derive(Accounts)]
#[instruction(amount_cents: u64)]
pub struct RecordVerdict<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [b"policy", policy.owner.as_ref(), policy.agent.as_ref()],
        bump = policy.bump
    )]
    pub policy: Account<'info, Policy>,
    #[account(
        init,
        payer = payer,
        space = 8 + Receipt::INIT_SPACE,
        seeds = [b"receipt", policy.key().as_ref(), &policy.receipt_count.to_le_bytes()],
        bump
    )]
    pub receipt: Account<'info, Receipt>,
    pub system_program: Program<'info, System>,
}

#[account]
#[derive(InitSpace)]
pub struct Policy {
    pub owner: Pubkey,
    pub agent: Pubkey,
    /// Cumulative USD budget in integer cents.
    pub budget_cents: u64,
    /// Cumulative USD amount approved so far, in integer cents.
    pub spent_cents: u64,
    pub min_evidence: u8,
    pub require_owner_approval: bool,
    pub receipt_count: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Receipt {
    pub policy: Pubkey,
    pub index: u64,
    pub verdict: u8,
    pub reason: u8,
    pub amount_cents: u64,
    pub evidence_count: u8,
    /// CoinGecko USD price used for pricing, scaled by 1_000_000.
    pub price_micro_usd: u64,
    /// SHA-256 of the CoinGecko coin id (e.g. "solana").
    pub token_hash: [u8; 32],
    /// SHA-256 of the canonical off-chain receipt (see src/gate.ts).
    pub receipt_hash: [u8; 32],
    /// Always false. The gate decides; it never pays.
    pub payment_executed: bool,
    pub created_at: i64,
    pub bump: u8,
}

#[error_code]
pub enum SpendGateError {
    #[msg("Arithmetic overflow in budget accounting")]
    ArithmeticOverflow,
    #[msg("Only the policy owner may update the policy")]
    Unauthorized,
}
