export const buckets = ["0-5", "6-10", "11+"];
export const points = (runs, pick) =>
  [10, 3, 0][
    Math.abs(buckets.indexOf(pick) - (runs <= 5 ? 0 : runs <= 10 ? 1 : 2))
  ];
const teams = [
  [
    "R. Sharma",
    "S. Gill",
    "V. Kohli",
    "S. Yadav",
    "R. Pant",
    "H. Pandya",
    "R. Jadeja",
    "A. Patel",
    "K. Yadav",
    "J. Bumrah",
    "M. Siraj",
  ],
  [
    "T. Head",
    "M. Marsh",
    "S. Smith",
    "G. Maxwell",
    "J. Inglis",
    "T. David",
    "M. Stoinis",
    "P. Cummins",
    "M. Starc",
    "A. Zampa",
    "J. Hazlewood",
  ],
];
export function delivery(last, event, ts = Date.now()) {
  const fresh = !last || last.end;
  const innings = fresh ? (last?.innings || 0) + 1 : last.innings;
  const old = fresh
    ? { legal: 0, total: 0, wickets: 0, strike: 0, other: 1, overRuns: 0 }
    : last;
  const team = (innings - 1) % 2,
    over = Math.floor(old.legal / 6) + 1;
  const batter = teams[team][old.strike],
    bowler = teams[1 - team][10 - ((over - 1) % 5)];
  const legalBall = !["wd", "nb"].includes(event),
    wicket = event === "W";
  const runs = legalBall ? Number(event) || 0 : 1;
  const legal = old.legal + Number(legalBall),
    complete = legalBall && legal % 6 === 0;
  const wickets = old.wickets + Number(wicket),
    total = old.total + runs;
  let strike = wicket ? wickets + 1 : old.strike,
    other = old.other;
  if (legalBall && runs % 2) [strike, other] = [other, strike];
  if (complete) [strike, other] = [other, strike];
  const target = fresh ? (team ? last.total + 1 : null) : old.target;
  const end =
    legal === 120 || wickets === 10 || (target !== null && total >= target);
  return {
    type: "ball",
    seq: (last?.seq || 0) + 1,
    innings,
    team: team ? "AUS" : "IND",
    over,
    ball: (old.legal % 6) + 1,
    event,
    runs,
    legalBall,
    wicket,
    batter,
    bowler,
    legal,
    total,
    wickets,
    strike,
    other,
    complete,
    end,
    target,
    overRuns: (fresh || old.over !== over ? 0 : old.overRuns) + runs,
    overs: Math.floor(legal / 6) + "." + (legal % 6),
    rate: legal ? +((total * 6) / legal).toFixed(2) : 0,
    ts,
  };
}
export function stats(balls) {
  const scores = new Map();
  for (const b of balls) {
    const row = scores.get(b.batter) || {
      name: b.batter,
      runs: 0,
      balls: 0,
      out: false,
    };
    if (b.legalBall) {
      row.runs += b.runs;
      row.balls++;
      row.out = b.wicket;
    }
    scores.set(b.batter, row);
  }
  return [...scores.values()].sort((a, b) => b.runs - a.runs);
}
