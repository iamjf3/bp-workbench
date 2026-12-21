# Read-only data sources

The workbench searches your parts data mart, reads assembly structures and supplier status from your ERP data marts, and looks up past purchase orders (POs) and links to their supplier quotes. It never writes to a mart or places orders. A historical price stays in its original currency and is separate from a current quote.

## Server settings

| Endpoint setting    | Display name setting      | Default name  | Optional secret           |
| ------------------- | ------------------------- | ------------- | ------------------------- |
| `PARTS_SOURCE`      | `PARTS_SOURCE_LABEL`      | Parts list    | `PARTS_SOURCE_TOKEN`      |
| `BOM_SOURCE`        | `BOM_SOURCE_LABEL`        | ERP BOMs      | `BOM_SOURCE_TOKEN`        |
| `PO_HISTORY_SOURCE` | `PO_HISTORY_SOURCE_LABEL` | PO history    | `PO_HISTORY_SOURCE_TOKEN` |
| `SUPPLIERS_SOURCE`  | `SUPPLIERS_SOURCE_LABEL`  | ERP suppliers | `SUPPLIERS_SOURCE_TOKEN`  |

Set each source independently to `demo` (default), `off`, or a full HTTPS endpoint URL. Outside production, HTTP also works on `localhost` and `127.0.0.1`. Keep credentials out of URLs. Labels are trimmed and limited to 60 characters.

For local Next.js development, copy the examples into your private `.env` and enter each token without the `Bearer` prefix. Never commit tokens. For Cloudflare, put only the URLs or modes and labels in `.env.cloudflare`. Generate the Worker config with `npm run cf:config` and verify the target. During an approved release, run the applicable commands and enter each secret at the prompt. [Each secret update deploys a Worker version immediately](https://developers.cloudflare.com/workers/configuration/secrets/#via-wrangler).

```sh
npx wrangler secret put PARTS_SOURCE_TOKEN
npx wrangler secret put BOM_SOURCE_TOKEN
npx wrangler secret put PO_HISTORY_SOURCE_TOKEN
npx wrangler secret put SUPPLIERS_SOURCE_TOKEN
```

Before connecting real data, verify access restrictions, read-only permissions, endpoint reachability from the server, and who can open quote links. The team picker alone provides no access control.

## Contract for each data mart

Serve GET at the configured URL. The workbench sends `Accept: application/json` and, if configured, `Authorization: Bearer <token>`. Return HTTP 200 with the JSON shown below, without extra fields or a wrapper. Use no redirects. The workbench times out after five seconds and returns 502 for failed or invalid responses.

Send strings for all values except arrays, objects and explicit nulls. The workbench trims strings. Part numbers and parent numbers are limited to 120 characters, revisions to 10 and descriptions to 1,000. Decimal strings use digits with an optional fractional part, up to 40 characters.

### Parts

`GET <PARTS_SOURCE>?q=A410&limit=12` returns an array of matches or `[]`. Search text is up to 120 characters. Return at most the requested limit (default 12, maximum 25).

```json
[{ "partNumber": "DEMO-A4100", "revision": "A", "description": "Sensor housing assembly" }]
```

A search with no text asks for the first parts to show when the box is opened. A match may also have `makeBuy`, `commodityCode`, `manufacturer`, `manufacturerPartNumber` and `qualityClauses` (up to 100, each up to 100 characters). They fill in a line added by hand.

### Bill of materials

`GET <BOM_SOURCE>?part=DEMO-A4100&revision=A` returns one bill of materials (BOM) or JSON `null` when missing. If the revision is omitted, return the current revision. Include 1–2,000 lines with one root matching the requested assembly. Each quantity is per unit of the parent. Use `MAKE` or `BUY`. Only `commodityCode` (100 characters), `manufacturer` and `manufacturerPartNumber` (200 each) and `qualityClauses` (a list) are optional. Quality clauses are read-only in the workbench.

A `BUY` line may have lines under it. The workbench quotes the whole part unless PO history shows only its parts were bought, and people can change either.

```json
{
  "partNumber": "DEMO-A4100",
  "revision": "A",
  "description": "Sensor housing assembly",
  "lines": [
    {
      "partNumber": "DEMO-A4100",
      "revision": "A",
      "description": "Sensor housing assembly",
      "parentPartNumber": null,
      "quantityPer": "1",
      "makeBuy": "MAKE"
    },
    {
      "partNumber": "DEMO-F0440-06",
      "revision": "A",
      "description": "Captive panel screw, M4",
      "parentPartNumber": "DEMO-A4100",
      "quantityPer": "6",
      "makeBuy": "BUY",
      "commodityCode": "FAST"
    }
  ]
}
```

### PO history

`GET <PO_HISTORY_SOURCE>?part=DEMO-F0440-06` returns up to 50 recent purchases, newest first, or `[]`. Use a calendar date (`YYYY-MM-DD`) and a three-letter currency code. Maximum lengths are 120 for the PO number, 40 for the line, 200 for the supplier and 500 for the quote reference. Use an HTTPS link (up to 2,048 characters) to the attached quote or `null` if unavailable.

```json
[
  {
    "poNumber": "DEMO-PO-20417",
    "poLine": "10",
    "poDate": "2026-03-17",
    "supplier": "Demo Fasteners",
    "quantity": "200",
    "unitPrice": "0.79",
    "currency": "USD",
    "quoteFileUrl": "https://example.com/quotes/DQ-20417",
    "quoteReference": "DQ-20417"
  }
]
```

With `parts` in place of `part` (up to 100 part numbers separated by commas), return the recent purchases of all of them, up to 1,000, each with its `partNumber`. The workbench uses this for the last PO on an RFQ, supplier suggestions and make or buy advice.

### Suppliers

`GET <SUPPLIERS_SOURCE>` returns every supplier, up to 5,000. `status` is `OK` or `HOLD`. `businessSize` is `SMALL`, `OTHER_THAN_SMALL` or `UNKNOWN`. `holdReason`, `commodityCodes` and `email` are optional.

```json
[
  {
    "supplierId": "DEMO-V109",
    "name": "Demo Granite Seal & Gasket",
    "businessSize": "SMALL",
    "socioeconomic": ["ANC"],
    "status": "HOLD",
    "holdReason": "Quality audit overdue"
  }
]
```

A workbench supplier is matched by its ERP number, or by name the first time. Its size, status and hold then come only from the ERP. Contacts stay in the workbench. A supplier on hold can't be sent an RFQ.

## Workbench API

All five GET routes require a signed-in user. `/api/data/sources` returns `{ "sources": [...] }` in the order `parts`, `bom`, `poHistory`, `suppliers`. Each status contains only `id`, `label` and `mode` (`demo`, `connected` or `off`).

`/api/data/parts`, `/api/data/bom`, `/api/data/po-history` and `/api/data/last-pos` take the same query parameters as the marts. Each returns its status as `source` alongside `parts`, `bom`, `prices` or `pos`, respectively. Disabled sources return empty arrays or a null BOM.
