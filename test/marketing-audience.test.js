import test from "node:test";
import assert from "node:assert/strict";
import { ageOn, previewAudience } from "../src/marketing-audience.js";
import { normaliseRule, starterFor } from "../src/messages.js";

test("campaign filters survive normalisation and leave bulk sending off", () => {
  const draft = starterFor("campaign", "newsletter");
  draft.on = true;
  draft.who.campaignAudience = { ageBand: "25-34", gender: "  Woman  ", visitMonths: "6" };
  const saved = normaliseRule(draft);
  assert.equal(saved.on, false);
  assert.deepEqual(saved.who.campaignAudience, { ageBand: "25-34", gender: "Woman", visitMonths: 6 });
  assert.deepEqual(normaliseRule(starterFor("campaign")).who.campaignAudience, { ageBand: "", gender: "", visitMonths: 0 });
  assert.equal(ageOn("2000-12-08", "2026-12-07"), 25);
  assert.equal(ageOn("2000-02-30", "2026-12-07"), null);
});

test("audience counts consented, unsuppressed addresses with one matching appointment", async () => {
  const link = (id) => ({ links: { self: "https://api.au1.cliniko.com/v1/example/" + id } });
  const patient = (id, extra = {}) => ({ id, accepted_email_marketing: true, email: `sample${id}@example.com`,
    date_of_birth: "1997-08-01", gender_identity: "Woman", ...extra });
  const appointment = (id, extra = {}) => ({ patient: link(id), business: link("10"), appointment_type: link("20"),
    practitioner: link("30"), starts_at: "2026-10-09T08:00:00Z", ...extra });
  const api = {
    async get(path) {
      if (path.startsWith("/patients")) return { patients: [
        patient("1"), patient("2", { accepted_email_marketing: false }), patient("3"),
        patient("4"), patient("5", { gender_identity: "Non-binary" }), patient("6"),
        patient("7", { email: "SAMPLE1@example.com" }), patient("8"),
      ] };
      assert.match(decodeURIComponent(path), /starts_at:>=2026-06-06T12:00:00.000Z/);
      return { individual_appointments: [
        appointment("1"), appointment("1"), appointment("2"),
        appointment("3", { cancelled_at: "2026-10-08T00:00:00Z" }),
        appointment("4"), appointment("5"), appointment("6", { business: link("99") }),
        appointment("7"), appointment("8", { starts_at: "2026-01-01T00:00:00Z" }),
      ] };
    },
  };
  const who = { campaignAudience: { ageBand: "25-34", gender: "woman", visitMonths: 6 },
    types: ["20"], practitioners: ["30"], locations: ["10"] };
  const result = await previewAudience(api, who, "Pacific/Auckland", new Set(["sample4@example.com"]), new Date("2026-12-07T00:00:00Z"));
  assert.deepEqual(result, { count: 1, partial: false });
});

test("a capped scan labels the count as partial", async () => {
  let pages = 0;
  const result = await previewAudience({ get: async () => {
    pages++;
    return { patients: [], links: { next: "/patients?page=2" } };
  } }, { campaignAudience: {}, types: [], practitioners: [], locations: [] }, "Pacific/Auckland");
  assert.deepEqual(result, { count: 0, partial: true });
  assert.equal(pages, 20);
});
