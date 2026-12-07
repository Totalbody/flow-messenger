import test from "node:test";
import assert from "node:assert/strict";
import {
  ageOn, genderOf, cleanAudience, choiceFields, describeAudience, typesFor,
  compileAudience, visitOf, patientMatches, startScan, stepScan, scanProgress, scanResult, previewAudience,
} from "../src/marketing-audience.js";
import { normaliseRule, starterFor } from "../src/messages.js";

const TZ = "Pacific/Auckland";
const NOW = new Date("2026-12-07T01:00:00Z"); // 2pm on 7 Dec in Auckland
const F1 = "11111111-1111-4111-8111-111111111111", O1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", O2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const link = (id) => ({ links: { self: "https://api.au1.cliniko.com/v1/example/" + id } });
const who = (audience = {}, rest = {}) => ({ types: [], practitioners: [], locations: [], ...rest,
  campaignAudience: cleanAudience(audience, !!(rest.types?.length || rest.practitioners?.length || rest.locations?.length)) });
const patient = (id, extra = {}) => ({ id, accepted_email_marketing: true, email: `sample${id}@example.com`,
  date_of_birth: "1997-08-01", sex: "Female", created_at: "2020-01-01T00:00:00Z", ...extra });
const visit = (id, extra = {}) => ({ patient: link(id), business: link("10"), appointment_type: link("20"),
  practitioner: link("30"), starts_at: "2026-10-09T08:00:00Z", ...extra });

test("a draft's group is tidied when saved, an older draft's is carried over, and bulk sending stays off", () => {
  const draft = starterFor("campaign", "newsletter");
  draft.on = true;
  draft.who.campaignAudience = { ageBand: "25-34", gender: "  Woman  ", visitMonths: "6" };
  const saved = normaliseRule(draft);
  assert.equal(saved.on, false);
  assert.deepEqual(saved.who.campaignAudience, { ageBands: ["25-34"], genders: ["female"], places: [], newMonths: 0,
    concessions: [], custom: {}, visitMonths: 6, notSeenMonths: 0, categories: [] });
  assert.deepEqual(normaliseRule(starterFor("campaign")).who.campaignAudience, cleanAudience());

  const a = cleanAudience({
    ageBands: ["65+", "nonsense", "under18"], genders: ["MALE", "robot"], places: ["Flat Bush,", "flat  bush", " 2013 "],
    newMonths: 7, concessions: ["401", "x", 401], visitMonths: 3, notSeenMonths: 6, categories: ["Massage", "massage "],
    custom: { [F1.toUpperCase()]: [O1, "junk"], "not-a-field": [O2] },
  });
  assert.deepEqual(a.ageBands, ["under18", "65+"]);
  assert.deepEqual(a.genders, ["male"]);
  assert.deepEqual(a.places, ["Flat Bush,", "2013"]);
  assert.equal(a.newMonths, 0, "only the months on offer");
  assert.deepEqual(a.concessions, ["401"]);
  assert.equal(a.notSeenMonths, 0, "leaving out longer than the time looked in makes no group");
  assert.deepEqual(a.categories, ["Massage"]);
  assert.deepEqual(a.custom, { [F1]: [O1] });
  // An appointment type, practitioner, location or category describes a visit: it needs a time.
  assert.equal(cleanAudience({}, true).visitMonths, 12);
  assert.equal(cleanAudience({ categories: ["Pilates"] }).visitMonths, 12);
  assert.equal(cleanAudience({ notSeenMonths: 6 }).visitMonths, 0, "not been in for six months, whenever before");
});

test("age and gender", () => {
  assert.equal(ageOn("2000-12-08", "2026-12-07"), 25);
  assert.equal(ageOn("2000-12-07", "2026-12-07"), 26);
  assert.equal(ageOn("2000-02-30", "2026-12-07"), null);
  assert.equal(genderOf({ sex: "Female" }), "female");
  assert.equal(genderOf({ sex: "Female", gender_identity: "Man" }), "male", "gender identity says who they are");
  assert.equal(genderOf({ sex: "Male", gender_identity: "Non-binary" }), "other");
  assert.equal(genderOf({ sex: "Not Specified" }), "unknown");
  assert.equal(genderOf({ sex: "Other" }), "other");
  assert.equal(genderOf({}), "unknown");
});

test("the group in words", () => {
  assert.equal(describeAudience(who()), "Everyone who takes marketing emails");
  assert.equal(describeAudience(who({ genders: ["female"], ageBands: ["25-34", "35-44"], visitMonths: 6, categories: ["Massage"] })),
    "Female · Aged 25 to 44 · Came in during the past 6 months for Massage");
  assert.equal(describeAudience(who({ ageBands: ["under18", "65+"], visitMonths: 12, notSeenMonths: 3 })),
    "Aged under 18, 65 or older · Came in during the past 12 months · But not in the past 3 months");
  assert.equal(describeAudience(who({ notSeenMonths: 1, places: ["Howick", "2014"] })),
    "Lives in Howick or 2014 · Hasn't come in during the past month");
  assert.equal(describeAudience(who({ visitMonths: 3 }, { types: ["20"], practitioners: ["30", "31"] }), { 20: "Sports massage" }),
    "Came in during the past 3 months for Sports massage, with 2 chosen practitioners");
});

test("Cliniko's own fields: only live tick-box and pick-one fields can make a group", () => {
  const fields = choiceFields({ sections: [
    { name: "Clinical", fields: [
      { name: "Main area treated", type: "checkboxes", token: F1, options: [{ name: "Lower back", token: O1 }, { name: "Old", token: O2, archived: true }] },
      { name: "Notes", type: "text", token: "22222222-2222-4222-8222-222222222222" },
      { name: "Gone", type: "radiobuttons", token: "33333333-3333-4333-8333-333333333333", archived: true, options: [{ name: "A", token: O2 }] },
    ] },
    { name: "Archived", archived: true, fields: [{ name: "X", type: "checkboxes", token: "44444444-4444-4444-8444-444444444444", options: [{ name: "A", token: O2 }] }] },
  ] });
  assert.deepEqual(fields, [{ id: F1, name: "Main area treated", section: "Clinical", options: [{ id: O1, name: "Lower back" }] }]);
  assert.deepEqual(choiceFields(null), []);
});

test("a category is the appointment types in it today", () => {
  const types = [{ id: "20", category: "Massage" }, { id: "21", category: "massage" }, { id: "22", category: "Physio" }];
  assert.equal(typesFor(who({ visitMonths: 6 }), types), null);
  assert.deepEqual(typesFor(who({ visitMonths: 6, categories: ["Massage"] }, { types: ["22"] }), types).sort(), ["20", "21", "22"]);
});

test("which patients are in a group", () => {
  const ctx = (audience, rest) => compileAudience(who(audience, rest), TZ, NOW);
  const yes = (p, audience) => patientMatches(patient("1", p), ctx(audience));
  assert.equal(yes({}, { ageBands: ["25-34"], genders: ["female"] }), true);
  assert.equal(yes({ date_of_birth: null }, { ageBands: ["25-34"] }), false, "no birthday on file is in no age group");
  assert.equal(yes({ city: "Flat Bush" }, { places: ["flat bush"] }), true);
  assert.equal(yes({ post_code: "2013" }, { places: ["Howick", "2013"] }), true);
  assert.equal(yes({ city: "Flat Bushland" }, { places: ["flat bush"] }), false, "whole words");
  assert.equal(yes({ created_at: "2026-09-01T00:00:00Z" }, { newMonths: 6 }), true);
  assert.equal(yes({}, { newMonths: 6 }), false);
  assert.equal(yes({ concession_type: link("401") }, { concessions: ["401", "402"] }), true);
  assert.equal(yes({}, { concessions: ["401"] }), false);
  const ticked = { custom_fields: { sections: [{ fields: [{ token: F1, options: [{ token: O1, selected: true }, { token: O2 }] }] }] } };
  assert.equal(yes(ticked, { custom: { [F1]: [O1] } }), true);
  assert.equal(yes(ticked, { custom: { [F1]: [O2] } }), false, "the choice is on the file but not ticked");

  // Visits: 6 months back from 7 Dec is the start of 7 June, Auckland time.
  const c = ctx({ visitMonths: 6, notSeenMonths: 1 }, { locations: ["10"] });
  assert.equal(c.visitFrom.toISOString(), "2026-06-06T12:00:00.000Z");
  assert.deepEqual(visitOf(visit("1"), c), { patientId: "1", matched: true, recent: false });
  assert.deepEqual(visitOf(visit("1", { starts_at: "2026-12-01T00:00:00Z", business: link("99") }), c), { patientId: "1", matched: false, recent: true });
  assert.equal(visitOf(visit("1", { cancelled_at: "2026-10-08T00:00:00Z" }), c), null);
  assert.equal(visitOf(visit("1", { did_not_arrive: true }), c), null);
  assert.equal(visitOf(visit("1", { starts_at: "2026-12-20T00:00:00Z" }), c), null, "a booking still to come is not a visit");
  assert.equal(visitOf(visit("1", { starts_at: "2026-01-01T00:00:00Z" }), c), null);
  assert.equal(patientMatches(patient("1"), c, { seen: new Set(["1"]), recent: new Set() }), true);
  assert.equal(patientMatches(patient("1"), c, { seen: new Set(["1"]), recent: new Set(["1"]) }), false);
  assert.equal(patientMatches(patient("2"), c, { seen: new Set(["1"]), recent: new Set() }), false);
});

// A pretend Cliniko: pages of 100, like the real one.
function fakeCliniko(patients, visits) {
  const calls = [];
  return { calls, async get(path) {
    const url = new URL("https://x" + path), page = Number(url.searchParams.get("page")) || 1;
    const rows = path.startsWith("/patients") ? patients : visits, key = path.startsWith("/patients") ? "patients" : "individual_appointments";
    calls.push(decodeURIComponent(path));
    return { [key]: rows.slice((page - 1) * 100, page * 100), total_entries: rows.length };
  } };
}

test("a count is of consenting, unsuppressed addresses, each once", async () => {
  const api = fakeCliniko([
    patient("1"), patient("2", { accepted_email_marketing: false }), patient("3"),
    patient("4"), patient("5", { gender_identity: "Non-binary" }), patient("6"),
    patient("7", { email: "SAMPLE1@example.com" }), patient("8"), patient("9", { archived_at: "2026-01-01T00:00:00Z" }),
    patient("10", { email: "" }),
  ], [
    visit("1"), visit("1"), visit("2"), visit("3", { cancelled_at: "2026-10-08T00:00:00Z" }),
    visit("4"), visit("5"), visit("6", { business: link("99") }), visit("7"), visit("8", { starts_at: "2026-01-01T00:00:00Z" }),
  ]);
  const group = who({ ageBands: ["25-34"], genders: ["female"], visitMonths: 6 }, { locations: ["10"] });
  const got = await previewAudience(api, group, TZ, new Set(["sample4@example.com"]), NOW);
  // 1 (and 7, the same address) are in; 2 said no; 3 cancelled; 4 unsubscribed; 5 isn't female; 6 another clinic; 8 too long ago.
  assert.deepEqual(got, { count: 1, canEmail: 5, patients: 10, partial: false });
  assert.match(api.calls[0], /^\/individual_appointments\?per_page=100&q\[\]=starts_at:>=2026-06-06T12:00:00\.000Z&q\[\]=starts_at:<2026-12-07T01:00:00\.000Z&q\[\]=business_id:=10&page=1$/);
  // Someone to leave out can have come in for anything, so Cliniko isn't asked to narrow the list.
  const lapsed = fakeCliniko([patient("1")], [visit("1")]);
  await previewAudience(lapsed, who({ visitMonths: 6, notSeenMonths: 1 }, { locations: ["10"] }), TZ, new Set(), NOW);
  assert.doesNotMatch(lapsed.calls[0], /business_id/);
});

test("a big clinic is counted in steps, inside Cliniko's limit, and picks up where it left off", async () => {
  const patients = Array.from({ length: 1234 }, (_, i) => patient(String(i + 1), { sex: i % 2 ? "Male" : "Female" }));
  const visits = Array.from({ length: 950 }, (_, i) => visit(String(i + 1)));
  const api = fakeCliniko(patients, visits);
  let clock = 1_000_000, steps = 0, state = startScan(who({ genders: ["female"], visitMonths: 6 }), TZ, null, NOW);
  assert.deepEqual(scanProgress(state), { step: 1, steps: 2, reading: "visits", read: 0, of: null });
  while (state.phase !== "done") {
    const before = api.calls.length;
    const wait = await stepScan(api, state, new Set(), { perMinute: 6, clock: () => clock });
    assert.ok(api.calls.length - before <= 6, "never more than the limit in a minute");
    state = JSON.parse(JSON.stringify(state)); // it is stored between steps
    if (state.phase !== "done") assert.ok(wait > 0 && wait <= 60_000);
    clock += wait;
    assert.ok(++steps < 20);
  }
  assert.equal(api.calls.length, 10 + 13);
  assert.equal(new Set(api.calls).size, 23, "no page read twice");
  assert.deepEqual(scanResult(state), { count: 475, canEmail: 1234, patients: 1234, partial: false });

  // A clinic past the page cap is told the number isn't everyone.
  const capped = await previewAudience(fakeCliniko(patients, []), who(), TZ, new Set(), NOW, { maxPages: 5 });
  assert.deepEqual(capped, { count: 500, canEmail: 500, patients: 500, partial: true });
});
