// Run with: `npm test` (in `ui/`).

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  knownServerIds,
  listQuerySpecific,
  serverFilterApplies,
  serverParamIds,
} from "./server-filter.ts";

const a = "6730c0ffee0000000000aaaa";
const b = "6730c0ffee0000000000bbbb";

const base = {
  showServerQuery: true,
  serverIds: [a, b],
  showAvailableUpdatesQuery: false,
  filterUpdateAvailable: false,
};

test("the Server filter applies to Stacks, Deployments and Repos only", () => {
  for (const type of ["Stack", "Deployment", "Repo"]) {
    assert.equal(serverFilterApplies(type, true), true, type);
    assert.equal(serverFilterApplies(type, false), false, type);
    assert.equal(serverFilterApplies(type, undefined), false, type);
  }
  for (const type of ["Server", "Build", "Builder", "Alerter", "Swarm"]) {
    assert.equal(serverFilterApplies(type, true), false, type);
  }
});

test("selected Servers are sent for Stacks, Deployments and Repos", () => {
  for (const type of ["Stack", "Deployment", "Repo"]) {
    assert.deepEqual(listQuerySpecific({ ...base, type }), {
      server_ids: [a, b],
    });
  }
});

test("no Servers are sent when the filter is off or empty", () => {
  assert.equal(
    listQuerySpecific({ ...base, type: "Stack", showServerQuery: false }),
    undefined,
  );
  assert.equal(
    listQuerySpecific({ ...base, type: "Stack", serverIds: [] }),
    undefined,
  );
});

test("nothing is added for other types", () => {
  for (const type of ["Server", "Build", "Procedure", "Builder"]) {
    assert.equal(
      listQuerySpecific({ ...base, type, showAvailableUpdatesQuery: true }),
      undefined,
      type,
    );
  }
  const specific = { states: ["Ok"] };
  assert.equal(
    listQuerySpecific({ ...base, type: "Build", specific }),
    specific,
  );
});

test("Pending Update is kept for Stacks and Deployments", () => {
  for (const type of ["Stack", "Deployment"]) {
    assert.deepEqual(
      listQuerySpecific({
        ...base,
        type,
        showAvailableUpdatesQuery: true,
        filterUpdateAvailable: true,
      }),
      { server_ids: [a, b], update_available: true },
    );
    assert.deepEqual(
      listQuerySpecific({
        ...base,
        type,
        serverIds: [],
        showAvailableUpdatesQuery: true,
      }),
      { update_available: false },
    );
  }
  assert.deepEqual(
    listQuerySpecific({
      ...base,
      type: "Repo",
      showAvailableUpdatesQuery: true,
      filterUpdateAvailable: true,
    }),
    { server_ids: [a, b] },
  );
});

test("the caller's specific wins", () => {
  assert.deepEqual(
    listQuerySpecific({
      ...base,
      type: "Stack",
      showAvailableUpdatesQuery: true,
      filterUpdateAvailable: true,
      specific: { server_ids: [b], update_available: false },
    }),
    { server_ids: [b], update_available: false },
  );
  // A Server page tab: the filter is off, its own Server stays.
  assert.deepEqual(
    listQuerySpecific({
      ...base,
      type: "Stack",
      showServerQuery: false,
      specific: { server_ids: [b] },
    }),
    { server_ids: [b] },
  );
});

test("unknown Server ids are dropped once the Servers load", () => {
  assert.deepEqual(knownServerIds([a, b], [{ id: a }]), [a]);
  assert.deepEqual(knownServerIds([a], []), []);
  assert.deepEqual(knownServerIds([a, b], [{ id: b }, { id: a }]), [a, b]);
});

test("Server ids pass through while the Servers load", () => {
  assert.deepEqual(knownServerIds([a, b], undefined), [a, b]);
  assert.deepEqual(knownServerIds([], undefined), []);
});

test("the selection is kept as is when every Server is known", () => {
  const selected = [a, b];
  assert.equal(knownServerIds(selected, [{ id: a }, { id: b }]), selected);
});

test("the URL's Server ids drop blanks and repeats, keeping their order", () => {
  assert.deepEqual(serverParamIds([b, a, b, "", a]), [b, a]);
  assert.deepEqual(serverParamIds([""]), []);
  assert.deepEqual(serverParamIds([]), []);
});
