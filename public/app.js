const $ = (s) => document.querySelector(s);
const api = "/api/matches/demo/";
let balls = [],
  chat = [],
  leaderboard = [],
  user,
  picks = [],
  socket,
  retry,
  noticeTimer;
function notice(text) {
  $("#notice").hidden = false;
  $("#notice").textContent = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($("#notice").hidden = true), 4000);
}
async function request(path, body) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + localStorage.token,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error || "Request failed.");
  return data;
}
function el(tag, text, cls = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = cls;
  return node;
}
function row(...children) {
  const div = el("div", "", "row");
  div.append(...children);
  return div;
}
function chip(b) {
  return el(
    "span",
    b.event,
    "chip " + (b.wicket ? "out" : b.runs >= 4 ? "big" : ""),
  );
}
function render() {
  const b = balls.at(-1);
  if (!b) return;
  $("#score").replaceChildren(
    b.team,
    el("b", b.total + "/" + b.wickets),
    b.overs + " ov",
  );
  $("#context").textContent =
    (b.team === "IND" ? "1st" : "2nd") +
    " innings  ·  CRR " +
    b.rate.toFixed(2) +
    (b.target ? "  ·  Target " + b.target : "") +
    (b.end ? "  ·  Complete" : "");
  $("#over").replaceChildren(
    ...balls.filter((x) => x.over === b.over).map(chip),
  );
  $("#runs").textContent = b.overRuns + " runs";
  $("#feed").replaceChildren(
    ...balls
      .slice(-24)
      .reverse()
      .map((x) =>
        row(
          el("small", x.over - 1 + "." + x.ball),
          chip(x),
          el("p", x.commentary),
        ),
      ),
  );
  const bat = new Map();
  for (const x of balls) {
    const r = bat.get(x.batter) || { runs: 0, count: 0 };
    if (x.legalBall) {
      r.count++;
      r.runs += x.runs;
      r.out = x.wicket;
    }
    bat.set(x.batter, r);
  }
  $("#bat").replaceChildren(
    row(el("p", "Batter"), el("b", "Runs (balls)")),
    ...Array.from(bat, ([name, r]) =>
      row(
        el("p", name + (r.out ? " · out" : " · not out")),
        el("b", r.runs + " (" + r.count + ")"),
      ),
    ),
    row(el("p", "Extras"), String(balls.filter((x) => !x.legalBall).length)),
  );
  const innings = b.innings + Number(b.end),
    over = b.end ? 1 : b.over + 1;
  const pick = picks.find((p) => p.innings === innings && p.ov === over);
  $("#prompt").textContent =
    over > 20
      ? "Final over in progress"
      : (b.end ? "Next innings · " : "") +
        "How many runs in over " +
        over +
        "?";
  for (const btn of $("#choices").children) {
    btn.disabled = !!pick || over > 20 || (!user && !navigator.onLine);
    btn.classList.toggle("selected", btn.textContent === pick?.bucket);
    btn.onclick = async () => {
      if (!user) return $("dialog").showModal();
      try {
        await request(api + "predictions", {
          innings,
          over,
          bucket: btn.textContent,
        });
        picks.push({ innings, ov: over, bucket: btn.textContent });
        render();
      } catch (e) {
        notice(e.message);
      }
    };
  }
  $("#pickInfo").textContent = pick
    ? "Locked in · " + pick.bucket + " runs"
    : "Exact bucket +10 pts · Adjacent +3 pts";
  const previous = balls.findLast(
    (x) =>
      (x.complete || x.end) &&
      picks.some((p) => p.innings === x.innings && p.ov === x.over),
  );
  const result = $("#result");
  result.hidden = !previous;
  if (previous) {
    const selected = picks.find(
      (p) => p.innings === previous.innings && p.ov === previous.over,
    );
    const actual = previous.overRuns <= 5 ? 0 : previous.overRuns <= 10 ? 1 : 2;
    const earned = [10, 3, 0][
      Math.abs(["0-5", "6-10", "11+"].indexOf(selected.bucket) - actual)
    ];
    result.textContent =
      "Over " +
      previous.over +
      " · " +
      previous.overRuns +
      " runs · You earned " +
      earned +
      " pts";
  }
  try {
    localStorage.score = JSON.stringify(balls);
  } catch {}
}
function recap(r) {
  if (!r) return;
  $("#recap").hidden = false;
  $("#recap").replaceChildren(
    el("h2", "Last innings"),
    el("p", r.line),
    ...r.highlights.map((x) => el("p", "• " + x)),
  );
}
function social() {
  $("#account").textContent = user ? "Sign out" : "Sign in";
  $("#rank").replaceChildren(
    ...leaderboard.map((p, i) =>
      row(el("b", "#" + (i + 1)), el("p", p.name), p.points + " pts"),
    ),
  );
  if (!leaderboard.length)
    $("#rank").append(row("No scores yet. Predict an over to join."));
  $("#chat").replaceChildren(
    ...chat.map((m) => {
      const p = el("p", "");
      p.append(el("b", m.name + "  "), m.text);
      return p;
    }),
  );
  if (!chat.length)
    $("#chat").textContent = "No messages yet. Start the conversation.";
  $("#chat").scrollTop = $("#chat").scrollHeight;
}
function status(text, live = false) {
  $("#status").textContent = text;
  $("#status").className = live ? "live" : "";
}
function connect() {
  clearTimeout(retry);
  const ws = (socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") +
      location.host +
      "/ws?matchId=demo&since=" +
      (balls.at(-1)?.seq || 0),
  ));
  ws.onopen = () => {
    status("● LIVE", true);
    function showModel() {
      if (socket !== ws || ws.readyState !== 1) return;
      request("/api/ai/status")
        .then((s) => {
          $("#model").textContent =
            s.mode === "local"
              ? s.ready
                ? "Local AI · Qwen 2.5"
                : "Local AI warming up…"
              : s.mode === "remote"
                ? "AI · Scorecard verified"
                : "Scorecard lookup";
          if (s.mode === "local" && !s.ready) setTimeout(showModel, 5000);
        })
        .catch(() => {});
    }
    showModel();
    request("/api/state")
      .then((s) => {
        if (socket !== ws) return;
        chat = [
          ...s.chat,
          ...chat.filter((m) => m.id > (s.chat.at(-1)?.id || 0)),
        ].slice(-60);
        recap(s.recap);
        leaderboard = s.leaderboard;
        picks = s.picks;
        user = s.user;
        social();
        render();
      })
      .catch(() => ws.close());
  };
  ws.onmessage = (e) => {
    if (socket !== ws) return;
    const m = JSON.parse(e.data);
    if (m.type === "summary") recap(m.recap);
    if (m.type === "ball") {
      const prev = balls.at(-1);
      if (prev && m.seq <= prev.seq) return;
      if (prev && m.seq !== prev.seq + 1) return ws.close();
      if (m.innings !== prev?.innings) {
        balls = [];
        picks = picks.filter((p) => p.innings >= m.innings);
      }
      balls.push(m);
      render();
      if (
        m.wicket &&
        localStorage.alerts === "yes" &&
        Date.now() - m.ts < 5000
      ) {
        notice("Wicket! " + m.batter + " is out.");
        try {
          if (localStorage.push !== "yes")
            new Notification("Wicket! " + m.batter + " is out.");
        } catch {}
      }
    }
    if (m.type === "commentary") {
      const b = balls.find((x) => x.seq === m.seq);
      if (b) {
        b.commentary = m.commentary;
        render();
      }
    }
    if (m.type === "chat" && !chat.some((x) => x.id === m.id)) {
      chat = [...chat, m].slice(-60);
      social();
    }
    if (m.type === "leaderboard") {
      leaderboard = m.leaderboard;
      social();
    }
  };
  ws.onclose = () => {
    if (socket === ws) {
      status(navigator.onLine ? "Reconnecting…" : "Offline · saved score");
      retry = setTimeout(connect, 1200);
    }
  };
}
async function start() {
  if (socket) {
    socket.onclose = null;
    socket.close();
    socket = null;
  }
  clearTimeout(retry);
  try {
    const s = await request("/api/state");
    ({ balls, chat, leaderboard, user, picks } = s);
    recap(s.recap);
    social();
    render();
    connect();
  } catch {
    balls = JSON.parse(localStorage.score || "[]");
    status(balls.length ? "Offline · saved score" : "Offline · retrying");
    render();
    retry = setTimeout(start, 3000);
  }
}
for (const btn of document.querySelectorAll("nav button"))
  btn.onclick = () => {
    for (const t of document.querySelectorAll("nav button")) {
      t.setAttribute("aria-pressed", String(t === btn));
      $("#" + t.dataset.tab).hidden = t !== btn;
    }
  };
let signup = false;
$("#switch").onclick = () => {
  signup = !signup;
  const name = $("#auth").elements.namedItem("name");
  name.hidden = !signup;
  name.required = signup;
  $("#title").textContent = signup ? "Create an account" : "Sign in";
  $("#switch").textContent = signup
    ? "Already registered? Sign in"
    : "Create an account";
  $("#authError").textContent = "";
};
$("#close").onclick = () => $("dialog").close();
$("#account").onclick = async () => {
  if (!user) return $("dialog").showModal();
  try {
    await request("/api/auth/logout", {});
    delete localStorage.token;
    user = null;
    social();
    start();
  } catch (e) {
    notice(e.message);
  }
};
$("#auth").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const data = await request(
      "/api/auth/" + (signup ? "signup" : "login"),
      Object.fromEntries(new FormData(e.target)),
    );
    localStorage.token = data.token;
    e.target.reset();
    $("dialog").close();
    notice("Welcome, " + data.user.name);
    start();
  } catch (e) {
    $("#authError").textContent = e.message;
  }
};
$("#say").onsubmit = async (e) => {
  e.preventDefault();
  if (!user) return $("dialog").showModal();
  const field = $("#say input");
  try {
    await request(api + "chat", { text: field.value });
    field.value = "";
  } catch (e) {
    notice(e.message);
  }
};
$("#ask").onsubmit = async (e) => {
  e.preventDefault();
  $("#answer").textContent = "Checking the scorecard…";
  try {
    $("#answer").textContent = (
      await request(api + "ask", { question: $("#ask input").value })
    ).answer;
    $("#ask input").value = "";
  } catch (e) {
    $("#answer").textContent = e.message;
  }
};
function ask(q) {
  $("#ask input").value = q;
  $("#ask").requestSubmit();
}
$("#sample").onclick = () => ask($("#sample").textContent);
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) {
  $("#voice").hidden = false;
  $("#voice").onclick = () => {
    const mic = new Speech();
    mic.lang = "en-IN";
    mic.onresult = (e) => ask(e.results[0][0].transcript);
    mic.onerror = () => notice("Voice unavailable. Type your question.");
    mic.start();
    notice("Listening…");
  };
}
function alertLabel() {
  $("#alerts").textContent =
    localStorage.alerts === "yes" ? "Alerts on" : "Wicket alerts";
}
alertLabel();
$("#alerts").onclick = async () => {
  const on = localStorage.alerts !== "yes";
  if (on && !user) return $("dialog").showModal();
  try {
    if (on && window.Notification && Notification.permission === "default")
      await Notification.requestPermission();
    if (
      "serviceWorker" in navigator &&
      window.PushManager &&
      Notification.permission === "granted"
    ) {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (on) {
        const { key } = await request("/api/push/key");
        sub ||= await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        await request(api + "push", { subscription: sub });
        localStorage.push = "yes";
      } else if (sub) {
        if (user)
          await request(api + "push", {
            subscription: sub,
            remove: true,
          }).catch(() => {});
        await sub.unsubscribe();
        delete localStorage.push;
      }
    }
  } catch {
    delete localStorage.push;
  }
  localStorage.alerts = on ? "yes" : "no";
  alertLabel();
  notice(
    on
      ? localStorage.push === "yes"
        ? "Background wicket alerts enabled."
        : "Wicket alerts on while this page is open."
      : "Alerts off.",
  );
};
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
start();
