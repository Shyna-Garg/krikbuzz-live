// Fixed column order, versioned independently of HTTP field order.
const keys =
  "type seq innings team over ball event runs legalBall wicket batter bowler legal total wickets strike other complete end target overRuns overs rate ts commentary".split(
    " ",
  );
export function pack(ball) {
  return JSON.stringify([1, ...keys.map((k) => ball[k])]);
}
export function unpack(data) {
  const row = JSON.parse(data);
  if (!Array.isArray(row)) return row; // original object format
  if (row[0] !== 1) throw Error("Unexpected ball schema");
  const ball = {};
  for (let i = 0; i < keys.length; i++) ball[keys[i]] = row[i + 1];
  return ball;
}
