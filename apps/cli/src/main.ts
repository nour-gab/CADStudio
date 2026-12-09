// The only CLI file that touches the terminal. Real adapters: UUIDv7 ids and the system clock.
import { createInterface } from "node:readline";
import { systemClock, uuidV7Ids } from "@cadweb/engine";
import { HELP, Session } from "./session";

const session = new Session({ ids: uuidV7Ids(), clock: systemClock });
const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "cad> " });

console.log(`cadweb headless engine. Type "help" for commands.\n${HELP}\n`);
rl.prompt();
rl.on("line", (line) => {
  if (["quit", "exit"].includes(line.trim().toLowerCase())) return rl.close();
  const out = session.run(line);
  if (out) console.log(out);
  rl.prompt();
});
rl.on("close", () => process.exit(0));
