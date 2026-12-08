// Patient feedback in one number. Pure, tested in test/feedback.test.js.
// Net Promoter Score: % of 9s and 10s less % of 0 to 6s, over real (not test) answers in the window.
export function nps(scores) {
  const n = scores.length;
  if (!n) return { responses: 0, promoters: 0, passives: 0, detractors: 0, score: null };
  const promoters = scores.filter((x) => x >= 9).length, detractors = scores.filter((x) => x <= 6).length;
  return { responses: n, promoters, passives: n - promoters - detractors, detractors, score: Math.round((100 * (promoters - detractors)) / n), average: Math.round((10 * scores.reduce((a, b) => a + b, 0)) / n) / 10 };
}
