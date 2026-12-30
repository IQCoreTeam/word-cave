// The carver's wallet and the one table it writes to. The wallet is made on
// first start and never leaves DATA_DIR; fund its address and it creates the
// db_root and the words table by itself before the first carving.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Connection, Keypair, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { contract, setRpcUrl, utils, writer } from "@iqlabs-official/solana-sdk";

const DB_ROOT_LABEL = "word-cave-v1";
const TABLE_LABEL = "words";
const COLUMNS = ["to", "from", "words", "at"];

export function openChain({ dataDir, rpc, gateway }) {
  const keyPath = dataDir + "/wallet.json";
  if (!existsSync(keyPath)) writeFileSync(keyPath, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
  const keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keyPath, "utf8"))));

  setRpcUrl(rpc);
  const connection = new Connection(rpc, "confirmed");
  const programId = contract.createInstructionBuilder().programId;
  const dbRootSeed = utils.toSeedBytes(DB_ROOT_LABEL), tableSeed = utils.toSeedBytes(TABLE_LABEL);
  const dbRootPda = contract.getDbRootPda(dbRootSeed, programId);
  const tablePda = contract.getTablePda(dbRootPda, tableSeed, programId);

  let tableReady = false;
  async function ensureTable() {
    if (tableReady) return;
    if (!(await connection.getAccountInfo(dbRootPda))) {
      const ix = contract.initializeDbRootInstruction(
        contract.createInstructionBuilder(),
        { db_root: dbRootPda, signer: keypair.publicKey, system_program: SystemProgram.programId },
        { db_root_id: Buffer.from(dbRootSeed) },
      );
      await sendAndConfirmTransaction(connection, new Transaction().add(ix), [keypair], { commitment: "confirmed" });
    }
    // Only this wallet may write, so nobody can cover the wall around the daily limit.
    if (!(await connection.getAccountInfo(tablePda)))
      await writer.createTable(connection, keypair, dbRootSeed, tableSeed, TABLE_LABEL, COLUMNS, "at", [], undefined, [keypair.publicKey]);
    tableReady = true;
  }

  return {
    wallet: keypair.publicKey.toBase58(),
    table: tablePda.toBase58(),
    balance: () => connection.getBalance(keypair.publicKey),
    async carve(row) {
      await ensureTable();
      const sig = await writer.writeRow(connection, keypair, dbRootSeed, tableSeed, JSON.stringify(row));
      // The gateway would find the row on its next scan; telling it now puts the words on the wall at once.
      fetch(gateway + "/table/" + tablePda.toBase58() + "/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ txSignature: sig, row }) }).catch(() => {});
      return sig;
    },
  };
}
