import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync((process.env.DATA_DIR || "data") + "/live.sqlite", {
  open: true,
});
const email = process.argv[2]?.toLowerCase();
if (
  !email ||
  !db.prepare("UPDATE users SET role='admin' WHERE email=?").run(email).changes
)
  throw Error("Specify a registered email.");
console.log("Role updated.");
