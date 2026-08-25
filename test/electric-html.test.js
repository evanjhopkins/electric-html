const test = require("node:test");
const assert = require("node:assert/strict");

const {
  deferred,
  element,
  jsonResponse,
  runElectricHtml,
} = require("./helpers/harness");

function requestStateElements() {
  return {
    error: element("p", { "eh-error": "" }),
    loaded: element("section", { "eh-loaded": "" }),
    loading: element("p", { "eh-loading": "" }),
  };
}

function assertRequestState(elements, visibleState) {
  for (const [state, element] of Object.entries(elements)) {
    assert.equal(element.hidden, state !== visibleState, `${state} visibility`);
  }
}

test("reports a missing eh-source and does not start polling", async () => {
  const harness = await runElectricHtml({ scriptAttributes: {} });

  assert.equal(harness.fetchCalls.length, 0);
  assert.equal(harness.timers.length, 0);
  assert.match(harness.errors[0][0], /eh-source/);
});

test("shows loading while the initial poll is pending", async () => {
  const state = requestStateElements();
  const response = deferred();

  await runElectricHtml({
    elements: Object.values(state),
    fetch: () => response.promise,
  });

  assertRequestState(state, "loading");
});

test("shows loaded after a successful poll", async () => {
  const state = requestStateElements();

  await runElectricHtml({
    elements: Object.values(state),
    fetch: async () => jsonResponse({}),
  });

  assertRequestState(state, "loaded");
});

test("shows error after a failed poll", async () => {
  const state = requestStateElements();

  await runElectricHtml({
    elements: Object.values(state),
    fetch: async () => {
      throw new Error("offline");
    },
  });

  assertRequestState(state, "error");
});

test("tracks loading and success for an action request", async () => {
  const state = requestStateElements();
  const actionResponse = deferred();
  const button = element("button", { "eh-get": "/refresh" });
  const harness = await runElectricHtml({
    elements: [...Object.values(state), button],
    fetch: (url) =>
      url.endsWith("/refresh")
        ? actionResponse.promise
        : Promise.resolve(jsonResponse({})),
  });

  assertRequestState(state, "loaded");
  const clickPromise = button.click();
  assertRequestState(state, "loading");

  actionResponse.resolve(jsonResponse({}));
  await clickPromise;

  assertRequestState(state, "loaded");
  assert.equal(harness.errors.length, 0);
});

test("shows error after a failed action request", async () => {
  const state = requestStateElements();
  const actionResponse = deferred();
  const failure = new Error("action failed");
  const button = element("button", { "eh-get": "/fail" });
  const harness = await runElectricHtml({
    elements: [...Object.values(state), button],
    fetch: (url) =>
      url.endsWith("/fail")
        ? actionResponse.promise
        : Promise.resolve(jsonResponse({})),
  });

  const clickPromise = button.click();
  assertRequestState(state, "loading");

  actionResponse.reject(failure);
  await clickPromise;

  assertRequestState(state, "error");
  assert.equal(harness.errors[0][0], "Action error:");
  assert.equal(harness.errors[0][1], failure);
});

test("shows error when an eh-provides response contains invalid JSON", async () => {
  const state = requestStateElements();
  const failure = new SyntaxError("invalid action JSON");
  const button = element("button", {
    "eh-get": "/refresh",
    "eh-provides": "",
  });
  const harness = await runElectricHtml({
    elements: [...Object.values(state), button],
    fetch: async (url) => {
      if (!url.endsWith("/refresh")) {
        return jsonResponse({});
      }
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        async json() {
          throw failure;
        },
      };
    },
  });

  await button.click();

  assertRequestState(state, "error");
  assert.equal(harness.errors[0][0], "Action error:");
  assert.equal(harness.errors[0][1], failure);
});

test("keeps loading visible for an eh-triggers follow-up poll", async () => {
  const state = requestStateElements();
  const triggeredPollResponse = deferred();
  const button = element("button", {
    "eh-get": "/refresh",
    "eh-triggers": "",
  });
  let pollCount = 0;
  const harness = await runElectricHtml({
    elements: [...Object.values(state), button],
    fetch: async (url) => {
      if (url.endsWith("/refresh")) {
        return jsonResponse({});
      }
      pollCount += 1;
      return pollCount === 1 ? jsonResponse({}) : triggeredPollResponse.promise;
    },
  });

  await button.click();
  assertRequestState(state, "loading");

  triggeredPollResponse.resolve(jsonResponse({}));
  await harness.flush();

  assertRequestState(state, "loaded");
});

test("keeps loading visible until overlapping requests settle", async () => {
  const state = requestStateElements();
  const pollResponse = deferred();
  const actionResponse = deferred();
  const button = element("button", { "eh-get": "/refresh" });
  const harness = await runElectricHtml({
    elements: [...Object.values(state), button],
    fetch: (url) =>
      url.endsWith("/refresh") ? actionResponse.promise : pollResponse.promise,
  });

  const clickPromise = button.click();
  assertRequestState(state, "loading");

  actionResponse.resolve(jsonResponse({}));
  await clickPromise;
  assertRequestState(state, "loading");

  pollResponse.resolve(jsonResponse({}));
  await harness.flush();
  assertRequestState(state, "loaded");
});

test("dispatches lifecycle events with immutable request details", async () => {
  const button = element("button", { "eh-get": "/refresh" });
  const harness = await runElectricHtml({ elements: [button] });

  await button.click();

  assert.deepEqual(
    harness.document.events.map((event) => event.type),
    [
      "electric-html:request",
      "electric-html:success",
      "electric-html:request",
      "electric-html:success",
    ],
  );

  const [pollRequest, pollSuccess, actionRequest, actionSuccess] =
    harness.document.events;
  assert.equal(pollRequest.detail.kind, "poll");
  assert.equal(pollRequest.detail.url, "https://example.test/state");
  assert.equal(pollSuccess.detail.status, 200);
  assert.equal(actionRequest.detail.kind, "action");
  assert.equal(actionRequest.detail.url, "https://example.test/refresh");
  assert.equal(actionSuccess.detail.status, 200);
  assert.ok(harness.document.events.every((event) => Object.isFrozen(event.detail)));
});

test("includes the request error in lifecycle error events", async () => {
  const failure = new Error("offline");
  const harness = await runElectricHtml({
    fetch: async () => {
      throw failure;
    },
  });

  assert.deepEqual(
    harness.document.events.map((event) => event.type),
    ["electric-html:request", "electric-html:error"],
  );
  assert.equal(harness.document.events[1].detail.kind, "poll");
  assert.equal(harness.document.events[1].detail.error, failure);
});

test("polls immediately using the configured source and route", async () => {
  const harness = await runElectricHtml({
    fetch: async () => jsonResponse({}),
  });

  assert.deepEqual(harness.fetchCalls, [["https://example.test/state"]]);
});

test("uses a one-second polling interval by default", async () => {
  const harness = await runElectricHtml();

  assert.equal(harness.timers.length, 1);
  assert.equal(harness.timers[0].delay, 1000);
});

for (const [value, expectedDelay] of [
  ["250", 250],
  ["250ms", 250],
  ["1s", 1000],
  ["1.5S", 1500],
  [" 2 s ", 2000],
]) {
  test(`parses an eh-interval of ${JSON.stringify(value)}`, async () => {
    const harness = await runElectricHtml({
      scriptAttributes: {
        "eh-source": "https://example.test",
        "eh-data-route": "/state",
        "eh-interval": value,
      },
    });

    assert.equal(harness.timers[0].delay, expectedDelay);
    assert.equal(harness.errors.length, 0);
  });
}

for (const value of ["", "soon", "0", "-5ms"]) {
  test(`falls back to one second for invalid interval ${JSON.stringify(value)}`, async () => {
    const harness = await runElectricHtml({
      scriptAttributes: {
        "eh-source": "https://example.test",
        "eh-data-route": "/state",
        "eh-interval": value,
      },
    });

    assert.equal(harness.timers[0].delay, 1000);
    assert.match(harness.errors[0][0], /invalid 'eh-interval'/);
  });
}

test("waits for a poll to finish before scheduling the next one", async () => {
  const firstResponse = deferred();
  const secondResponse = deferred();
  let requestCount = 0;
  const harness = await runElectricHtml({
    fetch: () => {
      requestCount += 1;
      return requestCount === 1 ? firstResponse.promise : secondResponse.promise;
    },
  });

  assert.equal(requestCount, 1);
  assert.equal(harness.timers.length, 0);

  firstResponse.resolve(jsonResponse({}));
  await harness.flush();
  assert.equal(harness.timers.length, 1);

  await harness.runNextTimer();
  assert.equal(requestCount, 2);
  assert.equal(harness.timers.length, 0);

  secondResponse.resolve(jsonResponse({}));
  await harness.flush();
  assert.equal(harness.timers.length, 1);
});

test("recovers and schedules another poll after a fetch failure", async () => {
  const failure = new Error("network unavailable");
  const harness = await runElectricHtml({
    fetch: async () => {
      throw failure;
    },
  });

  assert.equal(harness.timers.length, 1);
  assert.equal(harness.errors[0][0], "Polling error:");
  assert.equal(harness.errors[0][1], failure);
});

test("recovers and schedules another poll after invalid response JSON", async () => {
  const failure = new SyntaxError("invalid JSON");
  const harness = await runElectricHtml({
    fetch: async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      async json() {
        throw failure;
      },
    }),
  });

  assert.equal(harness.timers.length, 1);
  assert.equal(harness.errors[0][0], "Polling error:");
  assert.equal(harness.errors[0][1], failure);
});

test("does not render an unsuccessful polling response", async () => {
  const status = element("span", { "eh-data": "status" });
  status.textContent = "Last known value";
  let jsonCalled = false;
  const harness = await runElectricHtml({
    elements: [status],
    fetch: async () => ({
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
      async json() {
        jsonCalled = true;
        return { status: "error response" };
      },
    }),
  });

  assert.equal(jsonCalled, false);
  assert.equal(status.textContent, "Last known value");
  assert.equal(harness.timers.length, 1);
  assert.match(
    harness.errors[0][1].message,
    /GET https:\/\/example\.test\/state failed \(500 Internal Server Error\)/,
  );
});

test("renders string, number, zero, and boolean values", async () => {
  const name = element("span", { "eh-data": "name" });
  const count = element("span", { "eh-data": "count" });
  const zero = element("span", { "eh-data": "zero" });
  const active = element("span", { "eh-data": "active" });

  await runElectricHtml({
    elements: [name, count, zero, active],
    fetch: async () =>
      jsonResponse({ name: "ElectricHTML", count: 12, zero: 0, active: false }),
  });

  assert.equal(name.textContent, "ElectricHTML");
  assert.equal(count.textContent, "12");
  assert.equal(zero.textContent, "0");
  assert.equal(active.textContent, "false");
});

test("resolves nested object paths", async () => {
  const value = element("span", { "eh-data": "system.cpu.load" });

  await runElectricHtml({
    elements: [value],
    fetch: async () =>
      jsonResponse({ system: { cpu: { load: 42.5 } } }),
  });

  assert.equal(value.textContent, "42.5");
});

test("leaves existing content unchanged when a path is missing", async () => {
  const value = element("span", { "eh-data": "system.missing" });
  value.textContent = "Waiting";

  await runElectricHtml({
    elements: [value],
    fetch: async () => jsonResponse({ system: {} }),
  });

  assert.equal(value.textContent, "Waiting");
});

test("leaves content unchanged when an intermediate path is not an object", async () => {
  const value = element("span", { "eh-data": "system.status.label" });
  value.textContent = "Waiting";

  await runElectricHtml({
    elements: [value],
    fetch: async () => jsonResponse({ system: { status: "ready" } }),
  });

  assert.equal(value.textContent, "Waiting");
});

test("renders null as empty text", async () => {
  const value = element("span", { "eh-data": "status" });
  value.textContent = "Waiting";

  await runElectricHtml({
    elements: [value],
    fetch: async () => jsonResponse({ status: null }),
  });

  assert.equal(value.textContent, "");
});

test("applies multiplication, rounding, prefix, and postfix in order", async () => {
  const value = element("span", {
    "eh-data": "ratio",
    "eh-mult": "100",
    "eh-round": "1",
    "eh-prefix": "~",
    "eh-postfix": "%",
  });

  await runElectricHtml({
    elements: [value],
    fetch: async () => jsonResponse({ ratio: 0.4567 }),
  });

  assert.equal(value.textContent, "~45.7%");
});

test("rounds numeric strings to the requested precision", async () => {
  const value = element("span", {
    "eh-data": "temperature",
    "eh-round": "2",
  });

  await runElectricHtml({
    elements: [value],
    fetch: async () => jsonResponse({ temperature: "21.376" }),
  });

  assert.equal(value.textContent, "21.38");
});

test("binds string and numeric values to HTML attributes", async () => {
  const image = element("img", {
    "eh-data": "user.avatar",
    "eh-attr": "src",
  });
  const progress = element("progress", {
    "eh-data": "cpu.load",
    "eh-attr": "value",
    max: "100",
  });

  await runElectricHtml({
    elements: [image, progress],
    fetch: async () =>
      jsonResponse({
        cpu: { load: 42 },
        user: { avatar: "/avatars/electric.png" },
      }),
  });

  assert.equal(image.getAttribute("src"), "/avatars/electric.png");
  assert.equal(progress.getAttribute("value"), "42");
  assert.equal(progress.getAttribute("max"), "100");
  assert.equal(image.textContent, "");
});

test("formats values before binding them to attributes", async () => {
  const meter = element("div", {
    "eh-data": "completion",
    "eh-attr": "data-completion",
    "eh-mult": "100",
    "eh-round": "0",
    "eh-prefix": "~",
    "eh-postfix": "%",
  });

  await runElectricHtml({
    elements: [meter],
    fetch: async () => jsonResponse({ completion: 0.456 }),
  });

  assert.equal(meter.getAttribute("data-completion"), "~46%");
});

test("adds and removes boolean attributes across polls", async () => {
  const button = element("button", {
    "eh-data": "busy",
    "eh-attr": "disabled",
  });
  const values = [true, false, null];
  let requestCount = 0;
  const harness = await runElectricHtml({
    elements: [button],
    fetch: async () => {
      const busy = values[requestCount];
      requestCount += 1;
      return jsonResponse({ busy });
    },
  });

  assert.equal(button.getAttribute("disabled"), "");

  await harness.runNextTimer();
  assert.equal(button.hasAttribute("disabled"), false);

  button.setAttribute("disabled", "");
  await harness.runNextTimer();
  assert.equal(button.hasAttribute("disabled"), false);
});

test("leaves an existing attribute unchanged when data is missing", async () => {
  const image = element("img", {
    "eh-data": "user.avatar",
    "eh-attr": "src",
    src: "/avatars/fallback.png",
  });

  await runElectricHtml({
    elements: [image],
    fetch: async () => jsonResponse({ user: {} }),
  });

  assert.equal(image.getAttribute("src"), "/avatars/fallback.png");
});

test("rejects unsafe event-handler attribute bindings", async () => {
  const target = element("button", {
    "eh-data": "handler",
    "eh-attr": "onclick",
  });
  target.textContent = "Safe";

  const harness = await runElectricHtml({
    elements: [target],
    fetch: async () => jsonResponse({ handler: "alert('unsafe')" }),
  });

  assert.equal(target.hasAttribute("onclick"), false);
  assert.equal(target.textContent, "Safe");
  assert.match(harness.errors[0][0], /unsafe 'eh-attr'.*onclick/);
});

test("rejects empty and invalid attribute names", async () => {
  const emptyName = element("span", {
    "eh-data": "value",
    "eh-attr": "",
  });
  const invalidName = element("span", {
    "eh-data": "value",
    "eh-attr": "bad name",
  });

  const harness = await runElectricHtml({
    elements: [emptyName, invalidName],
    fetch: async () => jsonResponse({ value: "ignored" }),
  });

  assert.equal(emptyName.textContent, "");
  assert.equal(invalidName.hasAttribute("bad name"), false);
  assert.equal(harness.errors.length, 2);
  assert.ok(
    harness.errors.every(([message]) =>
      message.includes("invalid 'eh-attr' value"),
    ),
  );
});

test("binds attributes inside repeated list rows", async () => {
  const template = element("div", {}, [
    element("img", { "eh-li": "avatar", "eh-attr": "src" }),
  ]);
  const list = element("div", { "eh-data": "users" }, [template]);

  await runElectricHtml({
    elements: [list],
    fetch: async () =>
      jsonResponse({
        users: [{ avatar: "/alice.png" }, { avatar: "/bob.png" }],
      }),
  });

  assert.equal(list.children[1].children[0].getAttribute("src"), "/alice.png");
  assert.equal(list.children[2].children[0].getAttribute("src"), "/bob.png");
});

test("shows and hides elements using data truthiness", async () => {
  const showTruthy = element("div", { "eh-show": "truthy" });
  const showFalsy = element("div", { "eh-show": "falsy" });
  const hideTruthy = element("div", { "eh-hide": "truthy" });
  const hideFalsy = element("div", { "eh-hide": "falsy" });

  await runElectricHtml({
    elements: [showTruthy, showFalsy, hideTruthy, hideFalsy],
    fetch: async () => jsonResponse({ falsy: 0, truthy: "ready" }),
  });

  assert.equal(showTruthy.hidden, false);
  assert.equal(showFalsy.hidden, true);
  assert.equal(hideTruthy.hidden, true);
  assert.equal(hideFalsy.hidden, false);
});

test("resolves nested visibility paths and treats missing values as falsy", async () => {
  const nested = element("div", { "eh-show": "system.status.online" });
  const missingShow = element("div", { "eh-show": "system.missing" });
  const missingHide = element("div", { "eh-hide": "system.missing" });

  await runElectricHtml({
    elements: [nested, missingShow, missingHide],
    fetch: async () =>
      jsonResponse({ system: { status: { online: true } } }),
  });

  assert.equal(nested.hidden, false);
  assert.equal(missingShow.hidden, true);
  assert.equal(missingHide.hidden, false);
});

test("updates conditional visibility on every poll", async () => {
  const online = element("div", { "eh-show": "online" });
  const offline = element("div", { "eh-hide": "online" });
  let requestCount = 0;
  const harness = await runElectricHtml({
    elements: [online, offline],
    fetch: async () => {
      requestCount += 1;
      return jsonResponse({ online: requestCount > 1 });
    },
  });

  assert.equal(online.hidden, true);
  assert.equal(offline.hidden, false);

  await harness.runNextTimer();

  assert.equal(online.hidden, false);
  assert.equal(offline.hidden, true);
});

test("updates conditional visibility from an eh-provides response", async () => {
  const online = element("div", { "eh-show": "online" });
  const button = element("button", {
    "eh-get": "/connect",
    "eh-provides": "",
  });
  await runElectricHtml({
    elements: [online, button],
    fetch: async (url) =>
      url.endsWith("/connect")
        ? jsonResponse({ online: true })
        : jsonResponse({ online: false }),
  });

  assert.equal(online.hidden, true);
  await button.click();
  assert.equal(online.hidden, false);
});

test("hides and reports elements with conflicting visibility attributes", async () => {
  const conflict = element("div", {
    "eh-show": "online",
    "eh-hide": "online",
  });
  const harness = await runElectricHtml({
    elements: [conflict],
    fetch: async () => jsonResponse({ online: true }),
  });

  assert.equal(conflict.hidden, true);
  assert.match(harness.errors[0][0], /'eh-show'.*'eh-hide'.*cannot be used together/);
});

test("applies conditional visibility inside repeated list rows", async () => {
  const template = element("div", {}, [
    element("span", { "eh-li-show": "status.active" }),
    element("span", { "eh-li-hide": "status.active" }),
  ]);
  const list = element("div", { "eh-data": "users" }, [template]);

  await runElectricHtml({
    elements: [list],
    fetch: async () =>
      jsonResponse({
        users: [
          { status: { active: true } },
          { status: { active: false } },
        ],
      }),
  });

  assert.equal(list.children[1].children[0].hidden, false);
  assert.equal(list.children[1].children[1].hidden, true);
  assert.equal(list.children[2].children[0].hidden, true);
  assert.equal(list.children[2].children[1].hidden, false);
});

test("supports a row-level condition on the repeated row itself", async () => {
  const template = element("div", { "eh-li-show": "visible" }, [
    element("span", { "eh-li": "name" }),
  ]);
  const list = element("div", { "eh-data": "items" }, [template]);

  await runElectricHtml({
    elements: [list],
    fetch: async () =>
      jsonResponse({
        items: [
          { name: "Visible", visible: true },
          { name: "Hidden", visible: false },
        ],
      }),
  });

  assert.equal(list.children[1].hidden, false);
  assert.equal(list.children[2].hidden, true);
});

test("renders one list row per array item and preserves a hidden template", async () => {
  const template = element("div", {}, [
    element("span", { "eh-li": "timestamp" }),
    element("span", { "eh-li": "message" }),
  ]);
  const list = element("div", { "eh-data": "logs" }, [template]);

  await runElectricHtml({
    elements: [list],
    fetch: async () =>
      jsonResponse({
        logs: [
          { timestamp: "10:00", message: "Started" },
          { timestamp: "10:01", message: "Ready" },
        ],
      }),
  });

  assert.equal(list.children.length, 3);
  assert.equal(list.children[0].style.display, "none");
  assert.equal(list.children[1].style.display, "");
  assert.equal(
    list.children[1].querySelector('[eh-li="timestamp"]').textContent,
    "10:00",
  );
  assert.equal(
    list.children[1].querySelector('[eh-li="message"]').textContent,
    "Started",
  );
  assert.equal(
    list.children[2].querySelector('[eh-li="message"]').textContent,
    "Ready",
  );
});

test("renders list properties whose names contain CSS selector characters", async () => {
  const template = element("div", {}, [
    element("span", { "eh-li": 'customer"name' }),
    element("span", { "eh-li": "status]code" }),
  ]);
  const list = element("div", { "eh-data": "items" }, [template]);

  await runElectricHtml({
    elements: [list],
    fetch: async () =>
      jsonResponse({
        items: [
          {
            'customer"name': "Alice",
            "status]code": "ready",
          },
        ],
      }),
  });

  assert.equal(list.children[1].children[0].textContent, "Alice");
  assert.equal(list.children[1].children[1].textContent, "ready");
});

test("updates every list binding that uses the same property", async () => {
  const template = element("div", {}, [
    element("strong", { "eh-li": "name" }),
    element("span", { "eh-li": "name" }),
  ]);
  const list = element("div", { "eh-data": "items" }, [template]);

  await runElectricHtml({
    elements: [list],
    fetch: async () => jsonResponse({ items: [{ name: "ElectricHTML" }] }),
  });

  assert.equal(list.children[1].children[0].textContent, "ElectricHTML");
  assert.equal(list.children[1].children[1].textContent, "ElectricHTML");
});

test("leaves list bindings unchanged when a property is absent", async () => {
  const name = element("span", { "eh-li": "name" });
  name.textContent = "Unknown";
  const template = element("div", {}, [name]);
  const list = element("div", { "eh-data": "items" }, [template]);

  await runElectricHtml({
    elements: [list],
    fetch: async () => jsonResponse({ items: [{}] }),
  });

  assert.equal(list.children[1].children[0].textContent, "Unknown");
});

test("applies value formatting inside list rows", async () => {
  const template = element("div", {}, [
    element("span", {
      "eh-li": "ratio",
      "eh-mult": "100",
      "eh-round": "0",
      "eh-postfix": "%",
    }),
  ]);
  const list = element("div", { "eh-data": "items" }, [template]);

  await runElectricHtml({
    elements: [list],
    fetch: async () => jsonResponse({ items: [{ ratio: 0.42 }] }),
  });

  assert.equal(
    list.children[1].querySelector('[eh-li="ratio"]').textContent,
    "42%",
  );
});

test("replaces old list rows on subsequent polls", async () => {
  const template = element("div", {}, [
    element("span", { "eh-li": "name" }),
  ]);
  const list = element("div", { "eh-data": "items" }, [template]);
  let requestCount = 0;
  const harness = await runElectricHtml({
    elements: [list],
    fetch: async () => {
      requestCount += 1;
      return jsonResponse(
        requestCount === 1
          ? { items: [{ name: "First" }, { name: "Second" }] }
          : { items: [{ name: "Replacement" }] },
      );
    },
  });

  assert.equal(list.children.length, 3);
  await harness.runNextTimer();

  assert.equal(list.children.length, 2);
  assert.equal(
    list.children[1].querySelector('[eh-li="name"]').textContent,
    "Replacement",
  );
});

test("renders an empty array as only the hidden template", async () => {
  const list = element("div", { "eh-data": "items" }, [
    element("div", {}, [element("span", { "eh-li": "name" })]),
  ]);

  await runElectricHtml({
    elements: [list],
    fetch: async () => jsonResponse({ items: [] }),
  });

  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].style.display, "none");
});

test("issues an eh-get request when an initialized element is clicked", async () => {
  const button = element("button", { "eh-get": "/refresh" });
  const harness = await runElectricHtml({ elements: [button] });

  await button.click();

  assert.deepEqual(harness.fetchCalls, [
    ["https://example.test/state"],
    ["https://example.test/refresh"],
  ]);
});

test("preserves an existing application click handler", async () => {
  const button = element("button", { "eh-get": "/refresh" });
  let applicationClickCount = 0;
  const applicationHandler = () => {
    applicationClickCount += 1;
  };
  button.onclick = applicationHandler;
  const harness = await runElectricHtml({ elements: [button] });

  await button.click();

  assert.equal(button.onclick, applicationHandler);
  assert.equal(applicationClickCount, 1);
  assert.equal(harness.fetchCalls.length, 2);
});

test("uses an eh-provides response to update bindings", async () => {
  const status = element("span", { "eh-data": "status" });
  const button = element("button", {
    "eh-get": "/refresh",
    "eh-provides": "",
  });
  const harness = await runElectricHtml({
    elements: [status, button],
    fetch: async (url) =>
      url.endsWith("/refresh")
        ? jsonResponse({ status: "updated" })
        : jsonResponse({ status: "initial" }),
  });

  assert.equal(status.textContent, "initial");
  await button.click();
  assert.equal(status.textContent, "updated");
  assert.equal(harness.fetchCalls.length, 2);
});

test("eh-triggers polls state again after its action request", async () => {
  const status = element("span", { "eh-data": "status" });
  const button = element("button", {
    "eh-get": "/refresh",
    "eh-triggers": "",
  });
  let stateRequestCount = 0;
  const harness = await runElectricHtml({
    elements: [status, button],
    fetch: async (url) => {
      if (url.endsWith("/refresh")) {
        return jsonResponse({});
      }
      stateRequestCount += 1;
      return jsonResponse({
        status: stateRequestCount === 1 ? "initial" : "refreshed",
      });
    },
  });

  await button.click();
  await harness.flush();

  assert.equal(stateRequestCount, 2);
  assert.equal(status.textContent, "refreshed");
  assert.deepEqual(harness.fetchCalls.map(([url]) => url), [
    "https://example.test/state",
    "https://example.test/refresh",
    "https://example.test/state",
  ]);
});

test("an action with both eh-provides and eh-triggers processes both responses", async () => {
  const status = element("span", { "eh-data": "status" });
  const button = element("button", {
    "eh-get": "/refresh",
    "eh-provides": "",
    "eh-triggers": "",
  });
  let stateRequestCount = 0;
  const harness = await runElectricHtml({
    elements: [status, button],
    fetch: async (url) => {
      if (url.endsWith("/refresh")) {
        return jsonResponse({ status: "action" });
      }
      stateRequestCount += 1;
      return jsonResponse({
        status: stateRequestCount === 1 ? "initial" : "polled",
      });
    },
  });

  await button.click();
  await harness.flush();

  assert.equal(stateRequestCount, 2);
  assert.ok(["action", "polled"].includes(status.textContent));
  assert.equal(harness.fetchCalls.length, 3);
});

test("logs action request failures without an unhandled rejection", async () => {
  const failure = new Error("action failed");
  const button = element("button", { "eh-get": "/fail" });
  const harness = await runElectricHtml({
    elements: [button],
    fetch: async (url) => {
      if (url.endsWith("/fail")) {
        throw failure;
      }
      return jsonResponse({});
    },
  });

  await button.click();

  assert.equal(harness.errors[0][0], "Action error:");
  assert.equal(harness.errors[0][1], failure);
});

test("logs unsuccessful actions without providing data or triggering a poll", async () => {
  const status = element("span", { "eh-data": "status" });
  const button = element("button", {
    "eh-get": "/fail",
    "eh-provides": "",
    "eh-triggers": "",
  });
  let stateRequestCount = 0;
  let actionJsonCalled = false;
  const harness = await runElectricHtml({
    elements: [status, button],
    fetch: async (url) => {
      if (url.endsWith("/fail")) {
        return {
          ok: false,
          status: 404,
          statusText: "Not Found",
          async json() {
            actionJsonCalled = true;
            return { status: "incorrect" };
          },
        };
      }

      stateRequestCount += 1;
      return jsonResponse({ status: "initial" });
    },
  });

  await button.click();
  assert.match(
    harness.errors[0][1].message,
    /GET https:\/\/example\.test\/fail failed \(404 Not Found\)/,
  );
  await harness.flush();

  assert.equal(actionJsonCalled, false);
  assert.equal(stateRequestCount, 1);
  assert.equal(status.textContent, "initial");
  assert.equal(harness.fetchCalls.length, 2);
});
