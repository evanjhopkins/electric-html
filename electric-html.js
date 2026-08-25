(function () {
  const electricHtmlScriptTag = document.querySelector("[eh-source]");
  const source = electricHtmlScriptTag?.getAttribute("eh-source");
  const dataRoute = electricHtmlScriptTag?.getAttribute("eh-data-route");
  const intervalRaw = electricHtmlScriptTag?.getAttribute("eh-interval");
  if (!source) {
    console.error("ElectricHtml: 'eh-source' tag not found or had no value");
    return;
  }
  const pollInterval = parseInterval(intervalRaw);
  let activeRequests = 0;
  let requestBatchFailed = false;

  function parseInterval(value) {
    if (value === null) {
      return 1000;
    }

    const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s)?$/i);
    if (!match) {
      console.error(`ElectricHtml: invalid 'eh-interval' value "${value}"`);
      return 1000;
    }

    const duration = Number(match[1]);
    if (!Number.isFinite(duration) || duration <= 0) {
      console.error(`ElectricHtml: invalid 'eh-interval' value "${value}"`);
      return 1000;
    }

    return match[2]?.toLowerCase() === "s" ? duration * 1000 : duration;
  }

  function get(obj, path) {
    if (!obj || typeof obj !== "object" || !path || typeof path !== "string") {
      return undefined;
    }

    const keys = path.split(".");
    let current = obj;

    for (const key of keys) {
      if (
        current === null ||
        current === undefined ||
        typeof current !== "object"
      ) {
        return undefined;
      }

      current = current[key];

      if (current === undefined) {
        return undefined;
      }
    }

    return current;
  }

  function setRequestState(state) {
    for (const name of ["loading", "loaded", "error"]) {
      for (const el of document.querySelectorAll(`[eh-${name}]`)) {
        el.hidden = name !== state;
      }
    }
  }

  function dispatchRequestEvent(name, detail) {
    document.dispatchEvent(
      new CustomEvent(`electric-html:${name}`, {
        detail: Object.freeze(detail),
      }),
    );
  }

  function beginRequest(kind, url) {
    if (activeRequests === 0) {
      requestBatchFailed = false;
      setRequestState("loading");
    }
    activeRequests += 1;
    dispatchRequestEvent("request", { kind, url });
  }

  function finishRequest(kind, url, result) {
    if (result.error) {
      requestBatchFailed = true;
    }
    activeRequests -= 1;

    if (activeRequests === 0) {
      setRequestState(requestBatchFailed ? "error" : "loaded");
    }

    dispatchRequestEvent(result.error ? "error" : "success", {
      kind,
      url,
      ...result,
    });
  }

  async function request(kind, route, handleResponse) {
    const url = `${source}${route}`;
    beginRequest(kind, url);

    try {
      const response = await fetch(url);
      if (!response.ok) {
        const status = [response.status, response.statusText]
          .filter(Boolean)
          .join(" ");
        const details = status ? ` (${status})` : "";
        throw new Error(`ElectricHtml: GET ${url} failed${details}`);
      }

      const result = handleResponse ? await handleResponse(response) : response;
      finishRequest(kind, url, { status: response.status });
      return result;
    } catch (error) {
      finishRequest(kind, url, { error });
      throw error;
    }
  }

  async function pollData() {
    try {
      await request("poll", dataRoute, async (response) => {
        const data = await response.json();
        updateValues(data);
      });
    } catch (error) {
      console.error("Polling error:", error);
    }
  }

  const booleanAttributes = new Set([
    "allowfullscreen",
    "async",
    "autofocus",
    "autoplay",
    "checked",
    "controls",
    "default",
    "defer",
    "disabled",
    "formnovalidate",
    "hidden",
    "inert",
    "ismap",
    "itemscope",
    "loop",
    "multiple",
    "muted",
    "nomodule",
    "novalidate",
    "open",
    "playsinline",
    "readonly",
    "required",
    "reversed",
    "selected",
  ]);

  function formatValue(el, value) {
    const multStr = el.getAttribute("eh-mult");
    if (multStr !== null) {
      const mult = parseFloat(multStr);
      value = parseFloat(value) * mult;
    }

    const roundDecimalsStr = el.getAttribute("eh-round");
    if (roundDecimalsStr !== null) {
      const roundDecimalsInt = parseInt(roundDecimalsStr);
      value = parseFloat(value).toFixed(roundDecimalsInt);
    }

    const prefix = el.getAttribute("eh-prefix");
    if (prefix !== null) {
      value = `${prefix}${value}`;
    }

    const postfix = el.getAttribute("eh-postfix");
    if (postfix !== null) {
      value = `${value}${postfix}`;
    }

    return value;
  }

  function getBoundAttribute(el) {
    const rawName = el.getAttribute("eh-attr");
    if (rawName === null) {
      return null;
    }

    const name = rawName.trim();
    if (!name || !/^[^\s"'/>=]+$/.test(name)) {
      console.error(`ElectricHtml: invalid 'eh-attr' value "${rawName}"`);
      return undefined;
    }
    if (name.toLowerCase().startsWith("on")) {
      console.error(`ElectricHtml: unsafe 'eh-attr' value "${rawName}"`);
      return undefined;
    }

    return name;
  }

  function insertValueOnEl(el, value) {
    const attributeName = getBoundAttribute(el);
    if (attributeName === undefined) {
      return;
    }

    if (attributeName === null) {
      el.textContent = formatValue(el, value);
      return;
    }

    const normalizedName = attributeName.toLowerCase();
    if (booleanAttributes.has(normalizedName) && typeof value === "boolean") {
      if (value) {
        el.setAttribute(attributeName, "");
      } else {
        el.removeAttribute(attributeName);
      }
      return;
    }

    if (value === null) {
      el.removeAttribute(attributeName);
      return;
    }

    el.setAttribute(attributeName, formatValue(el, value));
  }

  function updateVisibility(el, data, showAttribute, hideAttribute) {
    const showPath = el.getAttribute(showAttribute);
    const hidePath = el.getAttribute(hideAttribute);

    if (showPath !== null && hidePath !== null) {
      el.hidden = true;
      console.error(
        `ElectricHtml: '${showAttribute}' and '${hideAttribute}' cannot be used together`,
      );
      return;
    }

    if (showPath !== null) {
      el.hidden = !Boolean(get(data, showPath));
    } else if (hidePath !== null) {
      el.hidden = Boolean(get(data, hidePath));
    }
  }

  function updateVisibilityBindings(data) {
    const elements = new Set([
      ...document.querySelectorAll("[eh-show]"),
      ...document.querySelectorAll("[eh-hide]"),
    ]);
    for (const el of elements) {
      updateVisibility(el, data, "eh-show", "eh-hide");
    }
  }

  function updateListVisibility(row, rowData) {
    const elements = new Set([
      row,
      ...row.querySelectorAll("[eh-li-show]"),
      ...row.querySelectorAll("[eh-li-hide]"),
    ]);
    for (const el of elements) {
      updateVisibility(el, rowData, "eh-li-show", "eh-li-hide");
    }
  }

  function attemptResolveList(maybeListEl, value) {
    if (Array.isArray(value)) {
      if (!maybeListEl.firstElementChild) {
        return false;
      }
      const template = maybeListEl.firstElementChild.cloneNode(true);
      template.style.display = "none";

      const newChildren = [template];
      for (const rowData of value) {
        const row = template.cloneNode(true);
        row.style.display = "";
        updateListVisibility(row, rowData);

        for (const rowDataEl of row.querySelectorAll("[eh-li]")) {
          const key = rowDataEl.getAttribute("eh-li");
          if (rowData !== null && Object.hasOwn(rowData, key)) {
            insertValueOnEl(rowDataEl, rowData[key]);
          }
        }
        newChildren.push(row);
      }
      maybeListEl.replaceChildren(...newChildren);
      return true;
    }
  }

  function updateValues(data) {
    updateVisibilityBindings(data);

    const dataEls = document.querySelectorAll(`[eh-data]`);
    for (const dataEl of dataEls) {
      const valueKey = dataEl.getAttribute("eh-data");
      let value = get(data, valueKey);
      if (value !== undefined) {
        if (attemptResolveList(dataEl, value)) {
          continue;
        }

        insertValueOnEl(dataEl, value);
      }
    }
  }

  function init() {
    const clickEls = document.querySelectorAll(`[eh-get]`);
    for (const clickEl of clickEls) {
      const route = clickEl.getAttribute("eh-get");
      const triggers = clickEl.hasAttribute("eh-triggers");
      const provides = clickEl.hasAttribute("eh-provides");
      clickEl.addEventListener("click", async () => {
        try {
          await request("action", route, async (response) => {
            if (triggers) {
              pollData();
            }
            if (provides) {
              const data = await response.json();
              updateValues(data);
            }
          });
        } catch (error) {
          console.error("Action error:", error);
        }
      });
    }
  }

  async function schedulePoll() {
    await pollData();
    setTimeout(schedulePoll, pollInterval);
  }

  init();
  schedulePoll();
})();
