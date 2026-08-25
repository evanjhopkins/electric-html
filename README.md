# ⚡ElectricHTML⚡

<p align="center">
  <strong>Turn plain HTML into a live, API-driven interface.</strong>
</p>

<p align="center">
  ElectricHTML is a tiny browser library for binding JSON responses directly to HTML with custom attributes.
  No components, no build step, no virtual DOM.
</p>

<p align="center">
  <a href="https://github.com/evanjhopkins/ElectricHTML/blob/main/LICENSE">MIT License</a>
</p>

## Why ElectricHTML

ElectricHTML is built for simple dashboards, status panels, control surfaces, and lightweight internal tools where you want live data without pulling in a full frontend framework.

- Attribute-driven bindings
- Works with plain HTML
- JSON polling out of the box
- Supports nested object paths
- Built-in text formatting helpers
- Native HTML attribute binding
- Conditional visibility bindings
- Simple action requests with `eh-get`
- Template-based array rendering
- Declarative loading and error states

## Quick Start

Drop the script into your page and point it at your API:

```html
<script
  eh-source="http://api.open-notify.org"
  eh-data-route="/iss-now.json"
  eh-interval="1s"
  src="https://cdn.jsdelivr.net/gh/evanjhopkins/ElectricHTML@main/electric-html.js"
></script>
```

Bind values anywhere in your markup:

```html
<main>
  <div eh-data="message"></div>
  <div eh-data="timestamp"></div>
  <div eh-data="iss_position.latitude"></div>
  <div eh-data="iss_position.longitude"></div>
</main>
```

If the API returns:

```json
{
  "message": "success",
  "iss_position": {
    "latitude": "51.6110",
    "longitude": "136.5931"
  },
  "timestamp": 1762101842
}
```

ElectricHTML updates the matching elements automatically.

## Mental Model

ElectricHTML watches your configured data endpoint, reads JSON from it, and maps values into the DOM using attribute selectors.

- `eh-source` defines the API origin
- `eh-data-route` defines the JSON endpoint to poll
- `eh-data` maps an element to a JSON path
- `eh-get` lets an element trigger a request

That means you can ship interactive pages with mostly HTML and a small amount of backend JSON.

## Core Example

```html
<script
  eh-source="https://example.com"
  eh-data-route="/api/state"
  src="https://cdn.jsdelivr.net/gh/evanjhopkins/ElectricHTML@main/electric-html.js"
></script>

<section>
  <h1 eh-data="title"></h1>
  <p eh-data="status"></p>
  <p eh-data="metrics.temperature" eh-postfix=" deg" eh-round="1"></p>
</section>
```

## Binding HTML Attributes

Use `eh-attr` with `eh-data` to write a value to one native HTML attribute instead of the element's text:

```html
<img eh-data="user.avatar" eh-attr="src" alt="User avatar">
<progress eh-data="cpu.load" eh-attr="value" max="100"></progress>
<button eh-data="busy" eh-attr="disabled">Deploy</button>
```

Formatting attributes still apply before ordinary attributes are written:

```html
<div
  eh-data="completion"
  eh-attr="data-completion"
  eh-mult="100"
  eh-round="0"
  eh-postfix="%"
></div>
```

Standard HTML boolean attributes such as `disabled`, `checked`, and `required` are added when the data value is `true` and removed when it is `false` or `null`. A null value also removes an ordinary bound attribute. Missing data leaves the existing attribute unchanged.

ElectricHTML rejects event-handler targets such as `onclick`. Other attribute values are passed to the browser, so applications should validate untrusted URLs and similar data at the API boundary.

## Conditional Visibility

Use `eh-show` and `eh-hide` to control an element with a JSON path:

```html
<div eh-show="system.online">Online</div>
<div eh-hide="system.online">Offline</div>
```

`eh-show` makes the element visible when the resolved value is truthy. `eh-hide` hides it when the value is truthy. Missing paths are treated as falsy, and nested paths work the same way as `eh-data`.

ElectricHTML uses standard JavaScript truthiness: `false`, `0`, an empty string, `null`, and missing values are falsy. Non-empty strings, including `"false"`, are truthy. Visibility is applied with the native `hidden` attribute.

Inside a repeated list, use row-relative conditions:

```html
<div eh-data="users">
  <article>
    <strong eh-li="name"></strong>
    <span eh-li-show="status.active">Active</span>
    <span eh-li-hide="status.active">Inactive</span>
  </article>
</div>
```

An element cannot use both show and hide attributes. ElectricHTML logs a configuration error and hides conflicting elements.

## Formatting Values

Use built-in formatting attributes to shape a value before it is inserted as text or an attribute.

### Supported attributes

- `eh-prefix`: prepends text
- `eh-postfix`: appends text
- `eh-round`: rounds numeric output with `toFixed`
- `eh-mult`: multiplies numeric values before rendering

### Example

```html
<div eh-data="price" eh-prefix="$" eh-round="2"></div>
<div eh-data="completion_rate" eh-postfix="%" eh-round="0"></div>
<div eh-data="cash_percent" eh-mult="100" eh-round="0" eh-postfix="%"></div>
```

## Triggering Requests

Elements can issue GET requests directly.

### Supported attributes

- `eh-get`: route to request from `eh-source`
- `eh-triggers`: poll state again after the request completes
- `eh-provides`: treat the response body as JSON and immediately update bound values

### Example

```html
<button eh-get="/api/increment" eh-triggers>
  Increment
</button>

<button eh-get="/api/calculate" eh-provides>
  Recalculate
</button>
```

## Request States

Add state markers anywhere on the page to show request progress and outcomes:

```html
<p eh-loading>Refreshing...</p>
<p eh-error>Could not load data.</p>

<section eh-loaded>
  <h2 eh-data="name"></h2>
  <p eh-data="status"></p>
</section>
```

ElectricHTML shows `eh-loading` during the initial request and whenever a poll or action is in progress. It shows `eh-loaded` after success and `eh-error` after failure. Inactive state elements receive the native `hidden` attribute.

When requests overlap, loading remains visible until all of them settle. If any request in that group fails, the final state is error.

ElectricHTML also dispatches lifecycle events on `document`:

- `electric-html:request` with `kind` and `url`
- `electric-html:success` with `kind`, `url`, and HTTP `status`
- `electric-html:error` with `kind`, `url`, and `error`

The `kind` is either `poll` or `action`. Event details are available through `event.detail`.

```js
document.addEventListener("electric-html:error", (event) => {
  console.error(event.detail.kind, event.detail.url, event.detail.error);
});
```

## Rendering Arrays

If an `eh-data` binding resolves to an array, ElectricHTML treats the container's first child as a template and repeats it for each item.

### Example response

```json
{
  "logs": [
    { "timestamp": "2025-11-04 10:32:15", "message": "Server started" },
    { "timestamp": "2025-11-04 10:32:18", "message": "Database connected" },
    { "timestamp": "2025-11-04 10:32:22", "message": "Ready to accept connections" }
  ]
}
```

### Markup

```html
<div eh-data="logs">
  <div>
    <span eh-li="timestamp" eh-prefix="[LOG] "></span>
    <span eh-li="message"></span>
  </div>
</div>
```

## Attribute Reference

| Attribute | Purpose |
| --- | --- |
| `eh-source` | Base URL for API requests |
| `eh-data-route` | Route used for polling JSON state |
| `eh-interval` | Intended polling interval configuration on the script tag |
| `eh-data` | JSON path to bind into an element |
| `eh-attr` | Write a bound value to one HTML attribute instead of text |
| `eh-show` | Show an element when a JSON path is truthy |
| `eh-hide` | Hide an element when a JSON path is truthy |
| `eh-get` | Route to request on click |
| `eh-triggers` | Re-fetch state after an action |
| `eh-provides` | Use action response JSON to update bindings |
| `eh-loading` | Show while one or more requests are active |
| `eh-loaded` | Show after requests complete successfully |
| `eh-error` | Show after a request failure |
| `eh-li` | Bind a property inside a repeated array row |
| `eh-li-show` | Show a repeated-row element when a row path is truthy |
| `eh-li-hide` | Hide a repeated-row element when a row path is truthy |
| `eh-prefix` | Add text before a rendered value |
| `eh-postfix` | Add text after a rendered value |
| `eh-round` | Render numbers with fixed decimals |
| `eh-mult` | Multiply a numeric value before rendering |

## Good Fit For

- Lightweight dashboards
- Monitoring pages
- Internal admin tools
- Kiosks and wallboards
- Simple interactive prototypes

## Philosophy

ElectricHTML sits in a small-space sweet spot:

- more dynamic than static HTML
- less overhead than a full SPA
- easy to drop into server-rendered pages

If you like the HTML-first ergonomics of tools like HTMX but want a tiny JSON-to-DOM binding layer, ElectricHTML is aimed at that workflow.

## Status

ElectricHTML is a small, single-file library with a straightforward surface area. It is best suited for focused use cases where simplicity matters more than a large plugin ecosystem.

## License

[MIT](https://github.com/evanjhopkins/ElectricHTML/blob/main/LICENSE)
