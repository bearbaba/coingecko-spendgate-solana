/**
 * Record gate verdicts on Solana (devnet by default).
 *
 * Flow: fetch a live CoinGecko SOL price -> evaluate spends with the
 * off-chain gate -> write each verdict to the Anchor program -> print
 * receipt PDAs and transaction links.
 *
 * Env:
 *   SOLANA_RPC_URL   default https://api.devnet.solana.com
 *   WALLET_PATH      default ~/.config/solana/id.json (throwaway devnet key)
 *   PROGRAM_ID       default: read from Anchor.toml [programs.devnet]
 *   COINGECKO_API_KEY / COINGECKO_PLAN  optional Analyst key
 *
 * Run: npm run record
 */

import * as anchor from "@coral-xyz/anchor";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { CoinGeckoClient } from "../src/coingecko.js";
import { evaluateSpend, sha256Hex, type GatePolicy, type SpendRequest } from "../src/gate.js";

const ev = (id: string, payload: string) => ({ evidenceId: id, payloadHash: sha256Hex(payload) });
const hexToBytes = (hex: string) => Array.from(Buffer.from(hex, "hex"));

function programIdFromAnchorToml(): string {
  const toml = readFileSync(new URL("../Anchor.toml", import.meta.url), "utf8");
  const match = /\[programs\.devnet\][^[]*spend_gate\s*=\s*"([^"]+)"/.exec(toml);
  if (!match) throw new Error("spend_gate program id not found in Anchor.toml");
  return match[1];
}

async function main(): Promise<void> {
  const rpcUrl = process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
  const walletPath = process.env.WALLET_PATH ?? `${homedir()}/.config/solana/id.json`;
  const programId = new anchor.web3.PublicKey(process.env.PROGRAM_ID ?? programIdFromAnchorToml());

  const connection = new anchor.web3.Connection(rpcUrl, "confirmed");
  const secret = JSON.parse(readFileSync(walletPath, "utf8")) as number[];
  const wallet = new anchor.Wallet(anchor.web3.Keypair.fromSecretKey(Uint8Array.from(secret)));
  const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
  anchor.setProvider(provider);

  const idl = JSON.parse(
    readFileSync(new URL("../target/idl/spend_gate.json", import.meta.url), "utf8"),
  );
  const program = new anchor.Program(idl, provider);
  console.log(`Program: ${programId.toBase58()}  RPC: ${rpcUrl}  Payer: ${wallet.publicKey.toBase58()}`);

  // HTTP-poll confirmation: some sandboxes cannot open the RPC websocket,
  // so confirm via getSignatureStatuses instead of signature subscriptions.
  async function sendAndPoll(builder: {
    transaction: () => Promise<anchor.web3.Transaction>;
    signers: (s: anchor.web3.Keypair[]) => unknown;
  }): Promise<string> {
    const tx = await builder.transaction();
    tx.feePayer = wallet.publicKey;
    tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;
    const signed = await wallet.signTransaction(tx);
    const sig = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false });
    for (let i = 0; i < 60; i++) {
      const st = (await connection.getSignatureStatuses([sig])).value[0];
      if (st?.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(st.err)}`);
      if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") return sig;
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error(`tx ${sig} not confirmed in 120s`);
  }

  const agent = anchor.web3.Keypair.generate();
  const [policyPda] = anchor.web3.PublicKey.findProgramAddressSync(
    [Buffer.from("policy"), wallet.publicKey.toBuffer(), agent.publicKey.toBuffer()],
    programId,
  );

  const initTx = await sendAndPoll(
    program.methods
      .initializePolicy(new anchor.BN(10_000), 2, true)
      .accountsPartial({ owner: wallet.publicKey, agent: agent.publicKey, policy: policyPda }) as never,
  );
  console.log(`Policy initialized: ${policyPda.toBase58()}  tx=${initTx}`);

  const client = new CoinGeckoClient();
  const quote = await client.getUsdPrice("solana");
  console.log(`CoinGecko SOL price: $${quote.usd} via ${quote.source} at ${quote.fetchedAt}`);

  let policy: GatePolicy = { budgetCents: 10_000n, spentCents: 0n, minEvidence: 2, requireOwnerApproval: true };
  const scenarios: Array<{ label: string; request: SpendRequest }> = [
    {
      label: "approved 0.5 SOL spend",
      request: {
        coinId: "solana",
        tokenAmount: "0.5",
        evidence: [ev("invoice-2026-121", "invoice body"), ev("vendor-quote-9", "quote body")],
        ownerApproved: true,
        purpose: "pay API credits",
      },
    },
    {
      label: "echo-chamber evidence",
      request: {
        coinId: "solana",
        tokenAmount: "0.5",
        evidence: [ev("invoice-2026-121", "invoice body"), ev("invoice-2026-121", "invoice body")],
        ownerApproved: true,
        purpose: "pay API credits",
      },
    },
    {
      label: "oversized spend",
      request: {
        coinId: "solana",
        tokenAmount: "5",
        evidence: [ev("invoice-2026-122", "invoice body"), ev("vendor-quote-10", "quote body")],
        ownerApproved: true,
        purpose: "pay API credits",
      },
    },
  ];

  for (const scenario of scenarios) {
    const { receipt, policy: next } = evaluateSpend(policy, scenario.request, quote);
    policy = next;
    const onChain = await (program.account as Record<string, { fetch: (k: anchor.web3.PublicKey) => Promise<{ receiptCount: anchor.BN }> }>).policy.fetch(policyPda);
    const index = onChain.receiptCount.toNumber();
    const [receiptPda] = anchor.web3.PublicKey.findProgramAddressSync(
      [Buffer.from("receipt"), policyPda.toBuffer(), new anchor.BN(index).toArrayLike(Buffer, "le", 8)],
      programId,
    );
    const tx = await sendAndPoll(
      program.methods.recordVerdict(
        new anchor.BN(receipt.amountCents.toString()),
        receipt.distinctEvidence,
        new anchor.BN(receipt.priceMicroUsd.toString()),
        hexToBytes(receipt.tokenHash),
        hexToBytes(receipt.receiptHash),
        scenario.request.ownerApproved,
        receipt.evidenceConflict,
        receipt.duplicateEvidence,
      )
      .accountsPartial({ payer: wallet.publicKey, policy: policyPda, receipt: receiptPda }) as never,
    );
    console.log(
      `${scenario.label}: off-chain=${receipt.verdict}/${receipt.reason} receipt=${receiptPda.toBase58()} tx=${tx}` +
        `\n  explorer: https://explorer.solana.com/tx/${tx}?cluster=devnet`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
