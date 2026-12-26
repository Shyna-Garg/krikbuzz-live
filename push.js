import { generateVAPIDKeys, sendNotification } from "web-push";
import { isIP } from "node:net";
export function validSubscription(sub) {
  try {
    const u = new URL(sub.endpoint);
    const trusted = [
      "fcm.googleapis.com",
      "web.push.apple.com",
      "updates.push.services.mozilla.com",
      "push.services.mozilla.com",
      "wns.windows.com",
    ];
    return (
      u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      !isIP(u.hostname) &&
      trusted.some(
        (host) => u.hostname === host || u.hostname.endsWith("." + host),
      ) &&
      Buffer.from(sub.keys.auth, "base64url").length === 16 &&
      Buffer.from(sub.keys.p256dh, "base64url").length === 65
    );
  } catch {
    return false;
  }
}
export function notifications(db) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS push_keys(id INTEGER PRIMARY KEY,keys TEXT); CREATE TABLE IF NOT EXISTS subscriptions(endpoint TEXT PRIMARY KEY,uid INTEGER,data TEXT)",
  );
  const row = db.prepare("SELECT keys FROM push_keys WHERE id=1").get();
  const keys = row ? JSON.parse(row.keys) : generateVAPIDKeys();
  if (!row)
    db.prepare("INSERT INTO push_keys VALUES(1,?)").run(JSON.stringify(keys));
  return {
    publicKey: keys.publicKey,
    save(uid, sub, remove) {
      if (!validSubscription(sub)) return false;
      if (remove)
        db.prepare("DELETE FROM subscriptions WHERE endpoint=? AND uid=?").run(
          sub.endpoint,
          uid,
        );
      else {
        if (
          db
            .prepare("SELECT count(*) n FROM subscriptions WHERE uid=?")
            .get(uid).n >= 5
        )
          return false;
        db.prepare("INSERT OR REPLACE INTO subscriptions VALUES(?,?,?)").run(
          sub.endpoint,
          uid,
          JSON.stringify(sub),
        );
      }
      return true;
    },
    async wicket(b) {
      const payload = JSON.stringify({
        title: "Wicket! " + b.batter + " is out",
        body:
          b.team + " " + b.total + "/" + b.wickets + " · " + b.overs + " overs",
        seq: b.seq,
      });
      const rows = db.prepare("SELECT * FROM subscriptions").all();
      while (rows.length) {
        await Promise.all(
          rows.splice(0, 10).map(async (row) => {
            try {
              await sendNotification(JSON.parse(row.data), payload, {
                TTL: 45,
                timeout: 5000,
                vapidDetails: {
                  ...keys,
                  subject:
                    process.env.VAPID_SUBJECT ||
                    "https://github.com/Shyna-Garg/krikbuzz-live",
                },
              });
            } catch (e) {
              if ([404, 410].includes(e.statusCode))
                db.prepare("DELETE FROM subscriptions WHERE endpoint=?").run(
                  row.endpoint,
                );
            }
          }),
        );
      }
    },
  };
}
