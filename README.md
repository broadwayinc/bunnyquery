# BunnyQuery Widget

An embeddable, dependency-free AI chat widget for [Skapi](https://www.skapi.com)-powered
projects. Drop it into any web page and your users get a full chat experience:
account login/signup, conversation history, file & folder uploads, and a settings
panel, all talking to your project's **BunnyQuery** AI agent.

BunnyQuery is a standalone vanilla-JS port of the [bunnyquery.com](https://www.bunnyquery.com)
dashboard chat. The **widget** ships as a single IIFE that exposes `window.BunnyQuery` plus one
stylesheet. Drop it in via `<script>`, no build step or framework required.

The package also exports the **framework-agnostic chat engine** that powers it
(`bunnyquery/engine`), the same DOM-free core the bunnyquery.com dashboard chat consumes, so
you can build your own chat UI on top of it. See
[Importing the chat engine](#importing-the-chat-engine).

**Current release: 1.16.0** on [npm](https://www.npmjs.com/package/bunnyquery). The
release-by-release changelog is [HISTORY.md](HISTORY.md).

## Features

- **AI chat** against your project's configured agent (Claude, OpenAI, Gemini or
  Grok under the hood), with animated pending indicators and a background indexing queue. A project
  that never picked a model runs on Claude Haiku 5.5, GPT-6 Luna, Gemini 3.5
  Flash-Lite or Grok 4.6.
- **Live replies**: the answer is painted into its bubble as the model writes it,
  always. A host that owns its skapi instance can also have each piece delivered over
  skapi's websocket the moment it is relayed (`liveStreaming`).
- **Grounded answers**: the agent answers only from the project's data, says so when
  the data does not have it, and names the file and page an answer came from as
  citation chips under the reply. The open web is off unless the project's owner
  turns it on (`webAccess`). A long file (a manual, a book) is searched by chapter
  from its contents list, and for a signed-in user the question goes along with the
  search so the server learns which page answered it.
- **"Wrong answer?"**: the latest answer that read data carries a small button that
  sends "This answer seems wrong. Please check it again against the documents." as
  an ordinary message, once per answer. The agent re-reads the cited pages and
  searches again, then corrects the answer, or corrects it and records the right
  page with an exact quote that proves it (signed-in users only), or keeps it and
  quotes the supporting text. A user's word alone never changes what search has
  learned.
- **Authentication**: email/password login, optional signup, password change,
  email verification, account recovery, and "Sign in with Google".
- **Conversation history**: paginated, with "Fetching history…" indicators on
  first load and on scroll-up.
- **Access levels**: the project's **Default access** (bunnyquery.com Settings) can be
  Public, Signed in users, Only me, Ask every time, or an **access level** from 2 to 99:
  files are then recorded at that level and only users whose own access level is that
  number or higher can ask about them. A folder can have its own default (the
  `folder_access_groups` key of `bq::settings`). A signed-in user whose access level is
  **below** the level in force for their uploads sees no attach button and cannot drop
  files; the MCP also refuses their chat's record writes.
- **Attachments**: drag-and-drop files and folders, per-file upload status
  (uploading / failed / indexed), overflow collapsing for large batches, and a
  prompt when an upload hits a file that already exists (skip / reindex only /
  overwrite, with "apply to all remaining"). Images are read with vision/OCR,
  large documents are read window by window in parallel lanes, spreadsheet rows
  are stored by the server directly, PDF pages are read as text where they have
  a text layer and rendered to page images where they do not, emails are read as
  their headers, body and attachment text, audio and video are transcribed and
  read part by part with their keyframes, and everything else extractable is
  inlined as text. A file the signed-in user already uploaded (same name, same
  content) that is indexed or still being indexed is not uploaded or indexed again
  (`skipDuplicateFiles`); a copy whose indexing failed or was cancelled is not
  skipped. See
  [Supported file types](#supported-file-types).
- **Background indexing**: an uploaded file is indexed in the background,
  across as many passes as it takes. The chat does not show it. The files of one
  send are a single line where they were sent ("3 files uploaded") that opens to
  their names, and a question sent with them is answered once they are read. How
  each file is doing, its steps, and Stop are on the Files page of bunnyquery.com.
- **Stop response**: a reply can be stopped at any moment. Under the line that
  says what is being done stands a "Stop response" button (Korean: "응답 중지")
  that cancels the running request on the server, marks the question as cancelled, and lets the next message go out
  at once instead of queueing behind it. A message still waiting in the queue
  has a small x on its own bubble.
- **Attachment parser plugins**: register a client-side parser so the widget
  extracts text in the browser from formats the model can't otherwise read, and
  indexes it directly. See [Attachment parser plugins](#attachment-parser-plugins).
- **Settings panel**, in place inside the chat: light/dark theme, account details,
  newsletter subscription, clear history, and remove account.
- **Theming**: light and dark modes via CSS custom properties; the choice is
  remembered in `localStorage` and falls back to the OS preference.

## Requirements

- A BunnyQuery project (you need its **project ID**).
- The [`skapi-js`](https://www.npmjs.com/package/skapi-js) SDK loaded on the page.
- A mount element with an explicit height (the widget fills its container).

## Quick start

Add the two BunnyQuery files and the Skapi SDK, give it a sized container, then
call `BunnyQuery.init()`:

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />

  <!-- Skapi SDK + BunnyQuery -->
  <script src="https://cdn.jsdelivr.net/npm/skapi-js@latest/dist/skapi.js"></script>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bunnyquery@latest/bunnyquery.css" />
  <script src="https://cdn.jsdelivr.net/npm/bunnyquery@latest/bunnyquery.js"></script>
</head>
<body style="margin: 0">
  <!-- The widget fills this element, so give it a height -->
  <div id="chatbox" style="width: 100%; height: 100dvh"></div>

  <script>
    // 1. Create your Skapi instance
    const skapi = new Skapi("<your-project-id>", { autoLogin: true });

    // 2. Mount BunnyQuery into the container
    BunnyQuery.init(skapi, "chatbox", {
      signup: true,
    });
  </script>
</body>
</html>
```

That's it. BunnyQuery takes over the `#chatbox` element and renders the login or
chat view depending on the user's session.

The widget needs `skapi-js` **2.1.0 or newer**, the release that added the `forwardRequest`
family. `init()` throws on an older SDK, which it recognises by a missing `forwardRequestHistory`
(not by `forwardRequest` alone: on an earlier SDK that name belongs to a different, retired method).
Loading `skapi-js@latest` as above always qualifies.

## What's in the package

| Path                          | Purpose                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------- |
| `bunnyquery.js`               | The widget IIFE. Exposes the global `window.BunnyQuery`. CDN / `<script>` drop-in. |
| `bunnyquery.css`              | The widget's full stylesheet, scoped under `.bq-agent` / `[data-bq-theme]`.      |
| `bunnyquery/engine`           | The framework-agnostic chat engine. Ships as ESM + CJS with TypeScript types.   |
| `bunnyquery/styles/chat.css`  | The shared chat-surface styles (bubbles, markdown, links) for an engine-built UI. |

The two widget files can be hosted yourself (same origin recommended) or loaded from a
CDN, no npm needed. The `engine` / `styles` subpaths are for bundler consumers
(`npm install bunnyquery`); see [Importing the chat engine](#importing-the-chat-engine).

## API

### `BunnyQuery.init(skapi, target, opts?)`

Mounts the widget. Returns the `BunnyQuery` object.

| Argument | Type                  | Description                                                        |
| -------- | --------------------- | ----------------------------------------------------------------- |
| `skapi`  | `Skapi`               | A constructed Skapi instance. **Required.**                       |
| `target` | `string \| Element`   | The mount element, or the `id` of one. **Required.**              |
| `opts`   | `object`              | Options (see below). Optional.                                    |

### Options

| Option                   | Type      | Default  | Description                                                                                  |
| ------------------------ | --------- | -------- | -------------------------------------------------------------------------------------------- |
| `theme`                  | `string`  | `null`   | Starting colour mode: `null` follows the visitor's OS setting (and changes with it), `"light"` or `"dark"` fixes it. A mode the visitor picks in the widget is saved and wins on later visits. |
| `title`                  | `string`  | `null`   | Header title text. `null` keeps `"BunnyQuery · <project name>"`; any string replaces the whole line, and `""` leaves the header title empty. It is one element, so it ellipsizes as a unit. |
| `inputPlaceholder`       | `string`  | `null`   | Placeholder in the chat composer. `null` keeps `"Ask anything about: <project name>"`; `""` shows no placeholder.                    |
| `showLogin`              | `boolean` | `true`   | Whether an **anonymous** visitor is offered a `Login` button in the chat header. Signed-in users are unaffected: they get the settings gear in that slot either way. Set `false` for an embed that handles its own auth, or that does not want visitors making accounts. |
| `bubbleFace`             | `string`  | `null`   | Image for a little face above each reply. Any value a CSS `url()` accepts: an `https` URL or a `data:` URI. `null` shows no face. Applied as the `--bq-bubble-face` custom property on the widget's own root, so two widgets on one page can carry different faces. |
| `signup`                 | `boolean` | `false`  | Enable signup flows (and account remove/recover). When `false`, only existing users can log in. |
| `googleClientId`         | `string`  | `null`   | Google OAuth client ID. Set this to show "Sign in with Google".                              |
| `googleClientSecretName` | `string`  | `"ggl"`  | The Skapi client-secret name holding your Google OAuth secret.                               |
| `signupConfirmationUrl`  | `string`  | `null`   | Link target used in the signup confirmation email. Defaults to the current page URL.         |
| `dev`                    | `boolean` | `false`  | Use the development MCP host and `skapi.app` db-CDN host instead of production.               |
| `mcpBaseUrl`             | `string`  | `null`   | Override the MCP OAuth server base URL entirely (advanced).                                   |
| `hostDomain`             | `string`  | `null`   | db-CDN host for temporary file URLs. Defaults to `skapi.app` (dev) / `skapi.com` (prod).     |
| `attachmentParsers`      | `array`   | `null`   | Client-side attachment parsers. See [Attachment parser plugins](#attachment-parser-plugins). |
| `windowedIndexing`       | `boolean` | `true`   | Server-driven windowed indexing for text and grid files (see [file types](#supported-file-types)). Pass `false` to fall back to agent-driven paging, which keeps the traversal inside the model's turn budget and the tab open. |
| `workerIndexEndings`     | `boolean` | `false`  | The worker writes the ending (done marker, run status) of a file read in one pass, such as an image, so closing or opening a page mid-pass cannot leave it 'working' or mark it "the page was closed". Turn on only once the skapi workers in your region carry the 2026-11-25 change. |
| `allowAnonymous`         | `boolean` | `null`   | Open the chat with no login for visitors without an account. `null` follows the project's own "Allow anonymous users" setting (`getConnectionInfo().conf.require_login`); `true`/`false` pins it. |
| `webAccess`              | `boolean` | `null`   | Whether the chat's answers may reach the open web (Claude `web_search` and `web_fetch`, OpenAI `web_search`). The project's own **Web access** switch on bunnyquery.com, under the message box of the project's chat (the `web_access` key of the project's `bq::settings` record, **off** unless the owner turned it on) is the **ceiling**, and this option may only restrict below it: `effective = projectSetting && webAccess !== false`. `null` or `true` follows the project; `false` turns the web off for this page whatever the project says; a value above the project setting has no effect. With the web off, answers come only from the project's files and database. Searches are billed by the AI provider to the project's own API key. Indexing is not affected. |
| `skipDuplicateFiles`     | `boolean` | `null`   | Whether a chat attachment the signed-in user **already uploaded** to this project (same stored file name, same size in bytes, same content, same uploader, found from the file's `src::` record, and a stored copy that finished indexing or is still being indexed) is skipped: it is neither uploaded nor indexed again, the chip reads "already uploaded", and the message uses the stored copy's url. The project's **Skip duplicate files** setting (the `skip_duplicate_files` key of `bq::settings`, **on** unless the owner turned it off) is the **ceiling**, and this option may only restrict below it: `effective = projectSetting && skipDuplicateFiles !== false`. `null` or `true` follows the project; `false` lets this page re-upload duplicates; a value above the project setting has no effect. A stored copy whose indexing failed or was cancelled is not a duplicate, so the file uploads as usual. The check never blocks an upload: a failed lookup, or one slower than 15 seconds, uploads as usual, and so does a file whose content cannot be compared. |
| `reuseMcpToolList`       | `boolean` | `true`   | OpenAI chat turns only: reuse the MCP tool listing OpenAI returned on an earlier turn of this page, so OpenAI does not fetch it again (about 0.6 s per turn). On unless `false`. Each reused turn's request and stored history row is about 31 to 34 KB larger. See `reuseMcpToolList` under `configureChatEngine`. |
| `liveStreaming`          | `boolean` | `false`  | Deliver the streamed reply over skapi's websocket as well as the poll, so each piece lands the moment the server relays it instead of on the next one-second poll tick. Streaming itself is not an option: the widget streams every reply whenever the page's `skapi-js` can carry skapi's half of the stream flag (it checks for `forwardRequestStream` and `forwardRequestFinalize`), and otherwise warns once and buffers. Off unless you ask for it: skapi's `joinRealtime` **replaces** the connection's group, so for the length of a turn it takes the room out from under whatever else your app uses realtime for. Purely an accelerator; with it off the reply still streams, on the poll's cadence. Before 1.16.0 this key meant "stream at all" and the socket was `liveStreamingRealtime`; that name is now ignored. |
| `statusPush`             | `boolean` | `false`  | Indexing status over skapi's websocket: each indexing pass asks the server for status messages, its poll then reads once a minute while they arrive and at once when one names it, and the chat re-reads its history when the socket reconnects. Off unless you ask for it, because it keeps a websocket open on your page's skapi instance (your own realtime callback never sees these messages). Needs skapi-js 2.5.0 or newer; with an older one it stays off. Purely an accelerator: every status on screen still comes from reading the request. |

### Rebranding the widget

Every piece of visible chrome the widget owns can be replaced from `init()`,
with no stylesheet override:

```js
BunnyQuery.init(skapi, "chatbox", {
  title: "Acme Support",                              // the header line, as ONE string
  inputPlaceholder: "Ask us anything...",             // the composer's placeholder
  starterQuestions: ["What are your opening hours?"], // offered in an empty chat; false shows none
  showLogin: false,                                   // no Login button for anonymous visitors
  bubbleFace: "https://acme.example/avatar.png",      // our face above each reply
  theme: "dark",                                      // and the colour scheme
});
```

The header is a single element reading `BunnyQuery · <project name>` by default;
`title` replaces that whole string rather than a part of it. For anything past
these four, the widget is themed with CSS custom properties; see
[Theming](#theming).

### Methods

The `BunnyQuery` global also exposes:

| Method                             | Description                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------- |
| `setTheme(theme)`                  | Apply `"light"` or `"dark"` and save it, like the visitor picking it.                |
| `toggleTheme()`                    | Switch between light and dark.                                                       |
| `logout()`                         | Sign the current user out and return to the login view.                             |
| `registerAttachmentParser(parser)` | Register a client-side attachment parser. May be called before or after `init()`. See [Attachment parser plugins](#attachment-parser-plugins). |
| `version`                          | The widget's package version string. Also logged to the console on `init()`.        |

```js
BunnyQuery.setTheme("dark");
BunnyQuery.toggleTheme();
BunnyQuery.logout();
```

> `init()` is idempotent: calling it twice logs a warning and returns the existing
> instance rather than re-mounting. On a successful mount it logs its version, e.g.
> `[bunnyquery] v1.16.0`.

See [HISTORY.md](HISTORY.md) for the release-by-release changelog.

## Supported file types

When a user attaches a file, BunnyQuery makes its contents available to the AI
automatically, detected by extension (with a MIME-type fallback), nothing to
configure.

An attachment is used in two places, and they take different routes:

- **In the chat message.** Extractable files are inlined as text; anything else
  (PDFs, images) is handed over as a temporary link. Server-side re-minting of
  chat links is deliberately off (an S3 presign is signed for GET only and 403s
  the HEAD probe OpenAI sends before downloading), so the CDN link is left in
  place; the turn is instead dispatched only once the indexing queue has drained,
  which is what keeps the link fresh.
- **In background indexing**, where the file is read in full and saved into the
  project's knowledge. This is the path with the window and page loops below.

The routes are tried in this order: a [parser plugin](#attachment-parser-plugins),
then PDF page rendering (and, for a recording, its transcript and keyframes), then
windowed or paged reading, then server-side extraction, then a plain link.

### 1. Images: read directly by the model (vision + OCR)

`.jpg` · `.jpeg` · `.png` · `.gif` · `.webp`

The image is attached to the request inline, so the model both **describes the
picture** and **reads any text in it (OCR)**. Works on every platform (Grok and
Gemini do not take GIFs).
Only images referenced in the **most recent** message are inlined (older links
may have expired).

When an image file is indexed, the model transcribes every character at whatever
angle it sits and reports how the text is turned (`text_rotation`). With the
2026-11-25 skapi worker, a photo whose orientation tag or format the AI would
misread (a sideways phone photo, a `.tif` or `.bmp` scan) goes out as an upright
converted copy, a photo whose text is still turned gets one second look turned
upright, and the transcription is stored as the file's page text, so a search for
a serial or part number finds the photo. This applies to new and re-indexed files.

### 2. PDFs: text pages as text, the rest as page images

`.pdf`

A PDF is read two ways, page by page. A run of pages that carries a text layer
and no pictures or drawings is read **as text**, fifteen pages per window. Every
other page (a scan, a photo, a page with figures) is indexed **visually**: the
proxy worker renders a window of pages to images and injects them as image blocks
in the indexing message. That window is five pages on Claude and on the OpenAI
models that accept full-resolution images, and two on OpenAI's downsampled and
nano tiers, on Gemini and on Grok. Tool-result images render on neither provider, which is why the pages
have to be in the message itself. Scanned PDFs work as well as digital ones, and a
born-digital PDF takes about a third of the passes it used to.

The worker advances the windows itself, off its renderer's true page count, and
reads several windows at once in parallel lanes sized to what the AI platform's
rate limits allow. Indexing a long document therefore does not depend on the
browser tab staying open, and does not depend on the model correctly declaring
itself finished. The verbatim text of every page (the text layer, or the model's
transcription of a scanned page) is stored with the file, so the agent can later
search it for an exact phrase or number and cite the page.

### 3. Large documents, spreadsheets & data: read window by window

```
.xls .xlsx .xlsm           grids: rows stored by the server directly, plus embedded photos
.ods                       OpenDocument sheets: rows stored by the server, like .xlsx
.csv .tsv .tab             row-bounded windows with absolute row numbers
.doc .docx .docm           word processor documents
.ppt .pptx .pptm           slide decks
.hwp .hwpx                 Hancom word processor
.odt .odp                  OpenDocument text and slides
.epub .rtf .html .htm      other long-form documents
.eml                       email: headers, body, attachment text
.txt .md .markdown .log    plain text
.json .jsonl .ndjson .xml .yaml .yml
```

These are read **one window at a time** and continued until the file is
exhausted, rather than inlined once. Whole-file extraction is capped at 200,000
characters, and against real files that cap was discarding most of every large
upload: a 5MB `.txt` indexed 4.0% of its content, a 4.8MB `.json` 4.2%, a
1.9M-character Korean `.txt` 10.5%, a `.docx` 70.6%. Nothing surfaced the loss,
because the agent received a plausible-looking document with no way to know most
of it was missing.

Two drivers exist for this loop. With `windowedIndexing` (the widget's default)
the **worker** reads a window per request and continues from the reader's own
cursor, so the traversal neither has to fit inside the model's turn budget nor
depends on the tab staying open. Without it the agent pages the file itself with
the `readFileContent` tool. Pass `windowedIndexing: false` to `init()` to opt
out; engine consumers opt in via `configureChatEngine` (see
[Importing the chat engine](#importing-the-chat-engine)).

Spreadsheet rows take a shorter road still: the server reads the sheet and stores
one record per row itself, with no model call and no tokens spent on the rows.
Word, text and e-mail windows are read in parallel lanes like PDF pages, and a
project indexes up to three documents at once.

A document whose pages are pictures (a scanned `.hwpx`, `.hwp`, `.docx`, `.pptx`,
`.odt` and so on, with no text or only a title) is read like a scanned PDF: with
the 2026-11-25 skapi worker, each page-sized picture is shown to the model as a
page, and its transcription is stored as that page's text. This applies to new and
re-indexed files.

### 4. Everything else extractable: inlined as text server-side

The skapi proxy downloads the file, extracts its text **server-side**, and
inlines that text into the request, so the model reads it directly with no
fetching. This keeps indexing consistent across model providers.

**Office, e-book & email** (binary/zip/MIME, parsed; includes legacy binary
`.doc`/`.xls`/`.ppt` and the macro-enabled `.docm`/`.xlsm`/`.pptm`):
`.doc` · `.docx` · `.docm` · `.xls` · `.xlsx` · `.xlsm` · `.ppt` · `.pptx` · `.pptm`
· `.hwp` · `.hwpx` · `.ods` · `.odt` · `.odp` · `.epub` · `.eml`

An `.eml` email yields its header block, its body and the text of every attached
document (spreadsheet, document, csv, calendar, the text layer of a PDF) inline;
pictures attached to or embedded in it are extracted into `__MEDIA__` like the
pictures in any other document, and every other attachment is listed by name
only, never saved as a separate file.

**Text, data, markup & source code** (decoded as text; `.html`/`.htm` have their
tags stripped and `.rtf` is parsed, control words and non-text groups discarded):

```
.csv .tsv .tab .txt .text .log .md .markdown .rst .json .ndjson .jsonl .geojson
.xml .yaml .yml .toml .ini .conf .cfg .properties .env .rtf .html .htm
.js .mjs .cjs .ts .tsx .jsx .py .rb .go .rs .java .kt .c .h .cpp .cc .hpp .cs
.php .swift .sh .bash .zsh .sql .css .scss .less .vue .svelte .tex .srt .vtt
```

Plus a **MIME fallback**: any file whose content type is text-like (`text/*`,
`application/json`, `application/xml`, `*+json`, `*+xml`, `*+yaml`, …) is decoded
even when its extension isn't in the list above.

Encoding is auto-detected: a UTF-32 or UTF-16 BOM is taken as definitive,
otherwise UTF-8 (BOM-aware), CP949/EUC-KR (Korean) and Latin-1 are all decoded
and scored, and the one producing the least mojibake wins. It is a scoring pass,
not a first-that-succeeds ladder, so one stray byte in a clean Korean file no
longer dumps the whole file into Latin-1. Extracted text is capped at **200,000
characters**; longer files are truncated with a `...[truncated for length;
showing the first 200000 of N characters. To read and index the WHOLE file, call
the readFileContent tool with this file's storage path; it returns the file
window by window (with images for scanned/photo content).]` marker. (The separate
client-side parser-plugin cap uses the shorter `...[truncated for length;
original N characters]` marker.) The formats listed in section 3 are windowed
precisely so they never hit that cap.

Note the overlap between sections 3 and 4 is deliberate: a `.docx` or a `.csv`
is windowed when it is indexed, and extracted whole when it rides along in a
chat message.

### 5. Audio and video: transcript and keyframes, part by part

```
video  .mp4 .m4v .mov .webm .mkv .avi .wmv .flv .mpg .mpeg .3gp .3gpp .3g2 .mts .m2ts .ogv .asf
audio  .mp3 .m4a .aac .wav .ogg .oga .opus .flac .wma .amr .aiff .aif .caf .weba .mka
```

A recording is indexed in background indexing only (needs the 2026-12-07 skapi
backend). The server decodes it once, transcribes the speech with whisper
large-v3-turbo (any language; silence and music are skipped) and, for a video, keeps
the keyframes that show something new: a cut to another shot, a slide or caption that
stays on screen, and one picture every two minutes. Movement alone (a speaker, a sign
interpreter, an animated backdrop) does not count as new. H.264, HEVC, VP8/VP9, AV1
and the common older codecs are read; phone videos are turned upright.

The model is then shown the recording one **part** at a time (5 minutes of video, 10
of audio, longer parts for very long files), each part as its timestamped transcript
plus up to 12 of its frames, and saves one record per part in the fixed table
`media_segments` (`start_seconds` indexed, the transcript verbatim, speakers, a
summary, the on-screen text). Every frame shown is also stored as a picture of its own,
`__MEDIA__/<file path>/frame HHhMMmSSsmmm.jpg`, with a `__MEDIA__` record, like the
pictures inside a document. In chat, an answer from a recording links to the moment,
`[12:30](db:talk.mp4#t=750)`, and the link opens the recording there.

Like PDFs, the worker drives the parts itself, so the tab may be closed. A one hour
video is usually ready for its first part within five minutes. The minutes indexed
are counted on the project's plan (Plan & Usage, "Audio/video indexing").

### 6. Anything else: a plain link

A file that is none of the above is handed to the model as a temporary link. The
model can open it only with its built-in web tool (**Claude** via `web_fetch`,
**OpenAI** and **Grok** via `web_search`, **Gemini** via `google_search` and
`url_context`; Google allows its search only on keys with billing), and those tools are attached only when the project's
**Web access** switch is on, which it is not by default. With the web
off, such a file is indexed from its name and metadata alone; register an
[attachment parser plugin](#attachment-parser-plugins) to read it in the browser.

> A provider's web tool opens document/page-style URLs, but not necessarily a
> bare *data-file* download (e.g. a raw `.csv`/`.tsv` link). That is why those
> data formats are extracted server-side instead of being left to the model.

### Caveats

- **Anything else**: a format covered by none of the above is indexed from its
  metadata. To support it, register your own
  [Attachment parser plugin](#attachment-parser-plugins), which runs in the browser
  and feeds parsed text straight into indexing.

### Re-indexing an existing file

Uploading over a file that already exists prompts for skip, "reindex only", or
overwrite. Choosing either of the latter two deletes the file's existing
`src::<path>` index record first, and the skapi backend cascades that delete to
the record's reference-linked children, so re-indexing **replaces** the file's
knowledge rather than duplicating it. That includes the file's contents list and
its search glossary. What search has learned about the file from people's
questions and corrections is kept while the stored content is the one that was
indexed ("reindex only") and removed when it was replaced by other content; the
dialog says so. When someone other than the project's owner reindexes, the MCP
server can keep other people's part only while it holds the owner's session.

### Files with the same content

Files whose stored bytes are identical (same md5 and size, same kind of file, whoever
uploaded them and whatever they are called) share **one index**. The first one is
indexed as usual and becomes the original; every later one is linked to it on the
server in a second or two, with no AI call, and search, outlines and totals count the
content once. The project's **Share one index for identical files** setting (the
`share_identical_files` key of `bq::settings`, **on** unless the owner turned it off)
decides it: while it is on, the engine adds `share_identical: true` to the
`_skapi_file_urls` entry of every file's FIRST indexing pass (never a continue pass),
and BunnyQuery's MCP reads the key again before it links anything. There is no
`init()` option for it.

- **In the chat** a linked file's row reads "Indexed <file>" with "Same content as
  <original>: linked in 1.2 s, no AI used" in place of the pass count. When the model
  cites it, it cites the original and says the copy is the same file.
- **A copy only links to a file at least as open as itself** (private to the same
  uploader's private files, authorized or public; authorized to authorized or public;
  public to public), so a link never points a reader at rows they could not read, and
  the server answers a reader who cannot read the original as having no index rather
  than naming it.
- **Overwriting an original** sends its copies to indexing again: the oldest becomes
  the new original (one real AI run) and the others link to it. A copy overwritten with
  different bytes simply gets its own index. Only the copies the overwriting user may
  re-index are sent (their own uploads; every copy for the project owner). Another
  user's copy keeps its link, the server answers it as having no index once the
  original holds other content (never the new content), and the Files page shows it
  red with a Reindex.

The engine's `identical.ts` exports what both clients use: `copyStatusOf` (a copy's
"Indexed via", "Waiting for", "Original removed or failed" state from its markers and
the live claim ids), `listLinkedCopies`, `listContentClaims`, `copiesToPromote` (with `promotableCopies`),
`indexGroupLinkedLabel`, and the owner's `findIdenticalFiles` / `linkIdenticalFile`.

### Filenames

Storage keys preserve Unicode letters, digits and spaces, NFC-normalized, so
Korean, Japanese and accented Latin filenames survive upload intact. Only
genuinely unsafe characters are replaced. The original name is always kept for
display.

## Attachment parser plugins

By default the chat agent reads images with vision/OCR, renders PDF pages to
images, reads large documents and spreadsheets window by window, and extracts
Office/OpenDocument/EPUB/email and text/data/code files on the server. See
[Supported file types](#supported-file-types). For any format read by **none**
of these (e.g. a proprietary binary format), register a **parser plugin**: it
runs in the browser, turns the uploaded file into text (or an HTML string), and
the widget sends that content **inline** for indexing. A parser plugin takes
precedence over every other route, so nothing is fetched or extracted for that
file.

BunnyQuery ships only the **mechanism**. You bring the parsing library (so the
widget stays lean and you choose which formats and which library).

A parser is a plain object:

```ts
interface AttachmentParser {
  name?: string;                                   // label, used in logs
  match: (file: { name: string; mime?: string }) => boolean;   // handle this file?
  parse: (file: File) => string | null | undefined | Promise<string | null | undefined>; // text or HTML; falsy = skip
}
```

The first parser whose `match` returns `true` wins. A parser that throws or
returns nothing is ignored, and the file falls back to its normal path. Output is
capped (~200k chars) before it is inlined.

### Example

Load whatever parsing library reads your format, then register a parser that
turns a `File` into text:

```html
<!-- bring your own parsing library, e.g. from a CDN -->
<script src="https://cdn.example.com/my-format-parser.js"></script>
<script>
  BunnyQuery.registerAttachmentParser({
    name: "my-format",
    match: (file) => /\.myext$/i.test(file.name),
    parse: async (file) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return window.myFormatParser.toText(bytes); // return plain text OR an HTML string
    },
  });

  BunnyQuery.init(skapi, "chatbox", { theme: "light" });
</script>
```

Equivalent one-shot form via init options:

```js
BunnyQuery.init(skapi, "chatbox", {
  attachmentParsers: [ myParser ],
});
```

Bundler consumers can import the same registry from the engine:

```js
import { registerAttachmentParser } from "bunnyquery/engine";
registerAttachmentParser(myParser);
```

## Theming

BunnyQuery is themed with CSS custom properties (`--bq-*`) under a
`[data-bq-theme="light"|"dark"]` attribute that the widget sets on its own root.
To customize colors, override the variables in your own stylesheet **after**
`bunnyquery.css`, scoped to `.bq-agent`:

```css
.bq-agent {
  --bq-main: #ff4fa3;
  --bq-ink: #111;
}
```

Until the visitor picks a mode, the widget follows their OS colour mode (or the
`theme` option, when the host sets one). A mode picked with the toggle or in
Settings is saved to `localStorage`, so a returning user keeps their choice.

The default colours are the bunnyquery.com dashboard chat's: in dark mode the
widget is a charcoal card (`--bq-paper` `#1b1b21`), dialogs sit one step
lighter (`--bq-bubble` `#26262e`) and text boxes are recessed (`--bq-field`
`#15151a`, edged with `--bq-input-line`).

Messages are in a reading font and the rest in a code font. A font set on `.bq-agent`
is used for both; `--bq-sans` sets the messages' font alone, `--bq-mono` the code
font. The widget loads no fonts itself: without IBM Plex Sans and IBM Plex Mono on
the page it uses the system's own.

Replies have no box: they are plain text on the card. The elements and classes
are still there (`.bq-message.is-assistant > .bq-bubble`), and the rule that
takes the box away weighs no more than `.bq-bubble` alone, so your own CSS wins.
To put replies in a box again:

```css
.bq-message.is-assistant .bq-bubble {
  padding: 0.55rem 0.7rem;
  border: 1px solid var(--bq-line);
  background: var(--bq-bubble);
}
```

## Importing the chat engine

`bunnyquery.js` is the ready-made widget. Under it sits a **framework-agnostic,
DOM-free chat engine**, the same core that powers both this widget and the
bunnyquery.com dashboard chat. Import it from `bunnyquery/engine` when you want to build your own chat
UI (React, Vue, Svelte, vanilla…) while reusing the engine's message/queue/typewriter/
cache state machine, request builders, markdown-message composition, and prompts.

Install the package, plus the `skapi-js` SDK (for the transport) and, if you don't
already have one, a markdown renderer such as `marked`:

```bash
npm install bunnyquery skapi-js marked
```

```ts
import {
  configureChatEngine,
  ChatSession,
  composeUserMessage,
  type ChatHost,
} from 'bunnyquery/engine';

// Shared chat-surface styles (message bubbles, rendered markdown, links).
// Pair it with your own container/layout CSS and the --bq-* design tokens.
import 'bunnyquery/styles/chat.css';

// 1. Inject the skapi transport + MCP endpoint ONCE at startup.
configureChatEngine({
  forwardRequest: (form, opts) => skapi.forwardRequest(form, opts),
  forwardRequestHistory: (params, fetchOptions) =>
    skapi.forwardRequestHistory(params, fetchOptions),
  mcpBaseUrl: 'https://mcp.skapi.com',
  poll: 0, // see the note below
});

// 2. Implement a ChatHost (identity, render/scroll hooks, the skapi
//    cancel/refresh surface) for your view, then drive a ChatSession.
const session = new ChatSession(host); // host: ChatHost
await session.loadHistory();
session.dispatchComposedMessage('Hello!'); // send a message
```

The engine owns chat **state and logic** and calls back into your view through the
`ChatHost` interface (render, scroll, identity, cancel/refresh). It has **no bundled
runtime dependencies**: you inject the skapi transport via `configureChatEngine()` and
render markdown yourself (e.g. with `marked`). Everything is fully typed: `ChatSession`,
`ChatHost`, `ChatMessage`, `ChatIdentity`, `ChatState`, `composeUserMessage`, the request
builders (`callClaudeWithPublicMcp` / `callOpenAIWithPublicMcp` / `callWirePlatformWithPublicMcp`, `getChatHistory`,
`notifyAgentSaveAttachment`), the prompt builders, and the token-budget / link / history
helpers. See the `.d.ts` shipped with `bunnyquery/engine`.

`configureChatEngine` options:

| Option                        | Type       | Description                                                                                                   |
| ----------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------ |
| `forwardRequest`              | `function` | `skapi.forwardRequest`, bound to your Skapi instance. The engine calls it as `forwardRequest(null, opts)`. **Required**, or its deprecated alias below. |
| `forwardRequestHistory`       | `function` | `skapi.forwardRequestHistory`, bound to your Skapi instance. **Required**, or its deprecated alias below.   |
| `mcpBaseUrl`                  | `string`   | MCP server base URL (you resolve prod vs dev). **Required.**                                                  |
| `poll`                        | `number?`  | Value attached as `poll` on every request. Omit it if your `forwardRequest` already resolves with the final body; pass `0` for the deployed `skapi-js@latest` (needed for the early ack + a manual `.poll()` handle that powers queued-send cancel, the widget's case). |
| `attachmentParsers`           | `array?`   | Client-side attachment parsers, registered at configure time. More can be added later with `registerAttachmentParser()`. See [Attachment parser plugins](#attachment-parser-plugins). |
| `windowedIndexing`            | `boolean?` | Opt in to **server-driven** windowed indexing for text and grid files (see [file types](#supported-file-types)). Off by default in the engine; the widget passes it as `true`. The deployed skapi workers support it; only leave it off against a self-hosted worker that does not yet strip the `_skapi_window` directive, where it would reach the provider as an unknown body field and fail the call terminally with no retry. |
| `workerIndexEndings`          | `boolean?` | The worker writes the done marker and run status of a single-pass indexing file (an image, or any file not rendered, windowed or paged), and the engine no longer marks such a run "Indexing stopped ... (the page was closed)". The engine always sends the request flag (`index_end` on the file's `_skapi_file_urls` entry; older workers ignore it); this switch only stops the client-side "lost" verdict. Off unless `true`: with a worker that predates it, a page closed mid-pass would leave the run 'working'. bunnyquery.com turns it on. |
| `webAccess`                   | `boolean?` | Whether a chat turn may reach the open web: Claude's `web_search` and `web_fetch` and OpenAI's `web_search` are attached to a chat request only when this resolves to `true`. The project's own `web_access` setting (the `bq::settings` record, read through `configureProjectSettings`; **off** unless the project owner turned it on) is the **ceiling** and this option may only restrict below it: `effective = projectSetting && webAccess !== false`. Leave it out or pass `true` to follow the project; `false` turns the web off for your host; a value above the project setting has no effect. `webAccessEnabled(serviceId)` and `resolveWebAccess(serviceId, override?)` answer the resolved switch (sync from the cache, or awaiting the settings fetch; `override` is a per-call host value that restricts the same way). Indexing passes keep their tools regardless. Pass the same value to `buildChatSystemPrompt({ webAccess })` so the prompt matches the tool list. |
| `skipDuplicateFiles`          | `boolean?` | Whether an attachment the signed-in user already uploaded to the project (same stored name, same size, same content, same uploader) is skipped by `ChatSession`'s upload path: not uploaded, not indexed, the turn using the stored copy's url. The project's `skip_duplicate_files` setting (**on** unless the owner turned it off) is the **ceiling** and this option may only restrict: `effective = projectSetting && skipDuplicateFiles !== false`. The check runs only when the host implements the optional `findDuplicateUpload(file)` hook; `findDuplicateUpload(skapi, { name, size, blob? }, userId, { service?, timeoutMs?, linkOf? })` from the barrel is the ready-made implementation, and bunnyquery.com uses it too: an ends-with `getUniqueId` lookup narrowed to `src::<name>` and `src::.../<name>`, then the first record whose `data.size_bytes` and `user_id` match AND whose stored copy finished indexing (`done::<path>` exists) or is still being indexed (its `run::<path>` record is `working` and started less than `RUN_RECORD_WORKING_STALE_MS`, 6 hours, ago). The match carries `indexing: 'done' | 'running'`. A copy whose indexing failed or was cancelled is not a match. With `blob` (the file) and `linkOf(storagePath)` (a plain `get-db` link) the content is compared too, by the md5 storage keeps; other content, or content that cannot be compared, is not a match. It never throws and its lookups end at `timeoutMs` (default `DUPLICATE_LOOKUP_TIMEOUT_MS`, 15 seconds): a failed or slow lookup answers `null` and the file uploads as usual. `skipDuplicateFilesEnabled(serviceId)` and `resolveSkipDuplicateFiles(serviceId)` answer the resolved switch. |
| `reuseMcpToolList`            | `boolean?` | OpenAI chat turns sent by `ChatSession` only: keep the `mcp_list_tools` item a response returned and send it in the next turn's `input`, so OpenAI skips the MCP tool handshake (about 0.6 s). **Off** unless `true` (the widget and bunnyquery.com turn it on; verified live on an OpenAI project 2026-11-25). Details and costs under "MCP tool listing reuse" below. |
| `forwardRequestFinalize`      | `function?` | `skapi.forwardRequestFinalize`, bound to your Skapi instance. Stores the version of a streamed turn that history keeps (the engine sends the assembled provider body, so it reads back exactly like a buffered turn) and releases that request's chunks. Without it a streamed turn is never finalized and its row stays empty. Together with `forwardRequestStream` it is what turns streaming on. |
| `forwardRequestStream`        | `function?` | `skapi.forwardRequestStream`, bound to your Skapi instance. The **second half of the durability guarantee**: a row that settles while no poll is attached (closed tab, discarded background tab, slept device) is never finalized, so its answer stays in the chunk store and its history row is terminal and empty. Given the request id this drains that turn's chunks in one pass; the engine parses them exactly as it parses a live stream and finalizes what it read, so each row is recovered at most once. Without it the engine mints no recovery marker at all, and without the pair the engine does not stream. |
| `onLiveStreamUpdate`          | `function?` | Observation hook for a streaming turn (`{ serverItemId, ownerKey, phase, text, thinkingText, toolNames, complete, errored }`). The engine already paints the answer text itself, so this is only for affordances it does not decide the presentation of. Never throw from it. |
| `liveStreaming`               | `boolean?` | Deliver streamed chunks over skapi's websocket as well. Off by default: `joinRealtime` replaces the connection's group for the length of a turn, so only a host that owns its skapi instance should opt in. Streaming itself has no key: the engine streams every chat turn whenever `forwardRequestFinalize` and `forwardRequestStream` are both handed over (`liveStreamingEnabled()`), and a host that wants buffered replies hands over neither. Before 1.16.0 this key meant "stream at all"; `liveStreamingRealtime` is now ignored. |
| `statusPush`                  | `boolean?` | Request status push (skapi-js 2.5.0+, with `onRequestStatus` below). Indexing passes are dispatched with `notify: true`, their polls idle at a once-a-minute heartbeat while status messages arrive, a message about a pass the page does not follow runs the queue check, and a reconnect runs `catchUpHistory()`. Off by default: it keeps a websocket open on the host's skapi instance. |
| `onRequestStatus`             | `function?` | `skapi.onRequestStatus`, bound to the host's skapi instance (skapi-js 2.5.0+). Required for `statusPush`. |
| `isRequestStatusLive`         | `function?` | `skapi.isRequestStatusLive`, bound to the host's skapi instance (skapi-js 2.5.0+). |
| `streamRecovery`              | `boolean?`  | Set `false` to force the read-back of already-streamed turns **off**, even though the chunk reader is injected. There is no need to set it to turn recovery on: injecting `forwardRequestStream` is what arms it. |
| `mintIndexDoneMarker`         | `function?` | Write the durable "indexing finished" marker (`done::<path>`, reference `src::<path>`, table `__INDEXING__`) for the runs this client knows are complete. Best-effort, must never throw. May return a promise that rejects when the write failed (not when the marker is already there): the engine then writes it again, up to 5 times. Without it the engine falls back to inference. |
| `upsertIndexRunRecord`        | `function?` | Create-or-update the per-file run record (`run::<path>`, reference `src::<path>`, table `__INDEXING__`), which is what lets chat rows and files-page badges paint without scanning background history. You implement the upsert (the records API has none) and the status precedence: `'working'` must never overwrite a terminal status. May return a promise that rejects when the write failed: the engine then writes it again, up to 5 times. Without it the engine uses the legacy scan/probe path. |
| `csrHistoryItemLookup`        | `function?` | Single-item `csr-poll` point lookup. Used by `ChatSession.hydrateCompactItems` to fetch a compact history stub's real body, by `readIndexSteps` for one file's indexing steps, and to settle every indexing pass (each file's first pass and the passes the worker runs in parallel): with it, each 10-second check of the indexing queue lists the finished passes and reads each one once by id, so a pass shows within about 10 seconds of finishing instead of waiting for the passes ahead of it to be polled one at a time. Without it stubs keep their server-extracted heads and indexing passes are polled as before. |
| `listIndexPasses`             | `function?` | `(service, storagePath) => Promise<string[]>`: the request ids of one file's indexing passes, read from the `pass::<storagePath>#<request id>` records the indexing worker writes as each pass starts (`getUniqueId` with the prefix `pass::<storagePath>#`, every page). With it and `csrHistoryItemLookup`, the chat history fetches the conversation only: a file's row comes from its `run::` record, says "Fetching status" until the indexing queue has answered and then Indexing, Queued, Indexed, Indexing failed or Indexing cancelled, and opening the row loads its steps ten at a time with a Load more button. Without it the history pages the indexing queue as before. |
| `readIndexProgress`           | `function?` | `(service, storagePath) => Promise<{ pages_saved, pages_total } \| null>`: reads a document's `prog::<storagePath>` record, which the MCP keeps up to date while the document's pages are saved. Asked by the 10-second check of the indexing queue for files still being indexed; a row then shows "175 of 530 pages" beside its passes. Without it a row shows passes only. |
| `forwardRequestStatus`        | `function?` | `skapi.forwardRequestStatus`, bound to the host's skapi instance (skapi-js 2.7.0+). With it and `forwardRequestRead`, the engine's reconciler follows every waiting chat turn and indexing pass with one batch status read per look (100 ids a call) instead of one poll each, and shows a queued turn running when the server says so. Without them the engine keeps its polls. |
| `forwardRequestRead`          | `function?` | `skapi.forwardRequestRead` (skapi-js 2.7.0+): one request as an envelope that always carries its status. Read once per item that turned terminal; a streamed turn is read from its chunk cursor until `final_seq`, then finalized with `ifAbsent`. |
| `forwardRequestQueueCounters` | `function?` | `skapi.forwardRequestQueueCounters` (skapi-js 2.7.0+): the tiny counter rows of the queues with waiting items, read on every look; the batch status read runs only when a counter moved, on a trigger (tab shown, wake, online, socket back), or once a minute. Without it every look reads the statuses. |
| `refreshRecords`              | `function?` | `(projectId) => void`: indexing of that project settled and none is left in the page's queue, so a records view should refresh. Called with no chat view too, in one tab only. |
| `saveSearchFinding`           | `function?` | `(finding) => Promise`: saves where a hard chat search found its answer (3+ tool calls, a cited file page) as a record in table `search_findings`: `unique_id` `find::<path>#p<page>`, `reference` `src::<path>` (a re-index removes it), the source file's own access group, and normalized tags from the question's key words and the search terms; when the page already has one, merge the new tags into it. The chat prompt checks these first and then reads the page itself, so a finding is a pointer, never a cached answer. Without it nothing is saved. |

**Removed config keys.** `clientSecretRequest`, `clientSecretRequestHistory`,
`clientSecretRequestFinalize` and `clientSecretRequestStream` are no longer read. Inject
`forwardRequest`, `forwardRequestHistory`, `forwardRequestFinalize` and `forwardRequestStream`
from skapi-js 2.1.0 or newer instead. A host that injects only the old keys gets a
"No request transport" error naming the keys to use. The engine sends the secret's name as
`secretName`, and every request names the project it runs against in `service` and `owner`.

**Answer mode.** A project may set how long the model thinks before a chat answer: the
`answer_mode` key of its `bq::settings` record (read through `configureProjectSettings`,
labelled **Answer mode** on the dashboard). `'fast'` sends effort `low` and `'thorough'`
sends effort `high` (OpenAI, Gemini and Grok `reasoning.effort`, Claude `output_config.effort`). Absent, or
any other value, is **Standard**: nothing is added and the request is the same as before
the setting existed. The field is sent only to models known to accept it (OpenAI gpt-5.4
and newer; Claude Opus 4.5 and newer, Sonnet 4.6 and newer, Haiku 5.5 and newer, Fable,
Mythos) and only on chat turns, never on indexing passes. The barrel exports
`ANSWER_MODES`, `ANSWER_MODE_OPTIONS` (value, label, hint), `ANSWER_MODE_SETTING_LABEL`,
`normalizeAnswerMode`, `answerModeFrom`, `projectAnswerMode(serviceId)`,
`resolveAnswerMode(serviceId)` and `chatEffortFields(platform, model, mode)`.

**MCP tool listing reuse (OpenAI, off by default in the engine, on in the widget).** With `reuseMcpToolList: true` in
`configureChatEngine`, on an OpenAI chat turn sent by `ChatSession` the engine keeps the
`mcp_list_tools` item the response returned and puts it in the next turn's `input`, right
after the system message, so OpenAI does not ask the MCP server for its tools again (four
requests, about 0.6 s). Verified on a live OpenAI chat on 2026-11-25: the next turn sent only
`initialize` before its first tool call. The item is kept in memory only, per exact MCP server URL, signed-in
or anonymous, project and user; a page reload starts empty. If a turn that carried it
fails, the entry is dropped and the turn is not retried (its error shows as usual). An
error that names the item turns reuse off for that project in this browser (localStorage);
another malformed-request error (400, 422, `invalid_request_error`) turns it off for the
page; a rate limit, provider 5xx or network error drops only the entry. A listing that
contains `$CLIENT_SECRET`, `$ACCESS_TOKEN` or `$ID_TOKEN` is never stored (the server
substitutes those literals in request data). Cost when on: each reused turn's request body
and stored history row is about 31 to 34 KB larger, and history pages return it. Claude
turns, indexing passes, and direct calls to `callOpenAIWithPublicMcp` without its last
`turn` argument are not affected.

### Display and paging helpers

Two shared transforms exist so that a second chat UI behaves identically to the
widget rather than approximately:

- **`buildChatDisplayList`** collapses a file's many background-indexing turns
  into one status row per indexing run, wherever those turns sit in the
  conversation, rendered at that run's newest turn. It is pure and
  view-agnostic; you render the resulting `DisplayEntry` list. Pair it with
  `ChatSession.cancelIndexingGroup(group)` to give the row a working Stop
  button, which cancels every queued and running pass of that file at once and
  ends the continuation chain.
- **`fillHistoryViewport` / `createHistoryFiller`** keep older history
  reachable. Paging is triggered only by scrolling to the top of the message
  box, so a box too short to scroll has no trigger at all. Implement
  the optional `ChatHost.onHistoryLoaded` hook, measure your own box, and let
  the loop page until the reader genuinely gained reachable content.
- **`citationsFor` / `citationLinkPart`** turn the retrieval note the engine keeps
  for a reply (`retrievalNoteOfAnswer`) into the file-and-page citations the
  widget shows under an answer: only the files that answer names, and a page or
  sheet when it names one the search returned (`note.cited`); `answerUsedNoDataTool` says whether a reply read
  no data at all.
- **`chatActivityLine(msg, now?, lang?)`** is the progress line under a waiting
  turn: "Reading your question", "Searching your files for "oil leak"",
  "Reading BP-252.pdf", "Looking at what it found", "Writing the answer". The
  engine records the step from the live stream (the tool the model called, its
  input, whether it answered) and the sentence moves on every
  `CHAT_ACTIVITY_ROTATE_MS` (4 seconds) while a step lasts, looping its list, so
  call it again about once a second and update only the text. It returns the
  sentence without dots: draw your own "still working" mark beside it. `lang` is a
  BCP 47 tag such as `navigator.language`; `ko` picks Korean, anything else
  English. The widget and bunnyquery.com show it in a chat turn's own waiting
  bubble, as a `span.bq-activity-text` next to
  the `.bq-loader`, which `chat.css` draws as a pulsing dot in front of the sentence. A turn that does not stream shows the thinking sentences,
  timed from when the bubble was first drawn.
- **`ChatSession.cancelPendingReply(msg, idx)`** is the "Stop response" control
  (`stopResponseLabel(msg, lang?)` gives its words):
  handed the pending assistant bubble, it cancels the running request on the
  server, marks the question cancelled and promotes the next queued message.
  `cancelQueuedMessage` does the same for a message still in the queue.
- **`ChatSession.canReportWrongAnswer(msg)` / `reportWrongAnswer(msg, pinned?)`**
  are the "Wrong answer?" button. The gate is a settled answer with a retrieval
  note (not the no-source mark), not cancelled, and the latest answer; one that
  was already reported keeps a disabled button (`wrongAnswerReported(msg)`).
  `reportWrongAnswer` sends `wrongAnswerMessage` through `dispatchComposedMessage`,
  so it is a normal visible turn; `wrongAnswerLabel` is the button's text.
- **`resetFileIndexOnServer({ service, owner?, storagePath })`** clears a file's index on the MCP (`/internal/index-reset`: the file record and everything that cascades from it, the agent's per-window records, and the `done::`, `run::` and `prog::` markers) before a Reindex or an Overwrite, through the host's `forwardRequest` with `$ACCESS_TOKEN`. Resolves to the server's answer (including the old record's `access_group`), or `null` when the MCP could not be reached, in which case the caller clears the index itself.
- **`findDuplicateUpload`** and the `configureProjectSettings` reader back the
  `skipDuplicateFiles` and `webAccess` switches; see the `configureChatEngine`
  table above.

Other optional `ChatHost` hooks worth implementing: `deleteExistingFileRecord`
(so a reindex replaces the file's knowledge instead of duplicating it) and
`promptOverwrite` (the skip / reindex / overwrite prompt).

`ChatSession.pausePolling(reason)` and `resumePolling(reason)` stop background
indexing polls when nobody is looking (a hidden tab, a detached view). Replies
the user is waiting on keep polling deliberately, so their results still land in
the cache. Server-side work is untouched either way, so pausing drops traffic,
never progress.

**The reconciler.** Everything the chat shows as unfinished (chat turns, indexing
passes, by request id) is followed by one timer chain per page: every 3 seconds while
the tab is visible and anything is waiting (once a minute while status messages
arrive), once a minute while hidden only for an indexing chain the browser drives, and
at once when the user comes back (tab shown, the computer awake, the network or the
socket back, the chat reopened). A look that fails on the way changes nothing on screen
and sets `state.reconnecting` (retried after 1, 2, 4 ... 30 seconds); a lost sign-in sets
`state.signInNeeded` until `ChatSession.noteSignedIn()`. A send whose answer was lost is
found by its client reference and never sent twice; one the server never received reads
"Not sent. Retry?" and `ChatSession.retryNotSent(msg)` sends it again on the user's
click. Side effects (the next pass of a file, run:: and done:: records, finalize) run in
one tab (`navigator.locks`), and count as done only when they worked: a failed write is
tried again (up to 5 times), so `mintIndexDoneMarker` and `upsertIndexRunRecord` should
return a promise that rejects when the write failed. Opening the chat view is a return:
the host reads the first page every time the view opens (`loadHistory`), merged by id.
An indexing chain the browser drives is kept in localStorage until it ends, so a reload
carries on with its next pass. Hosts tell the engine about a view opening
(`noteViewOpened()`), passes they push to `bgTaskQueue` (`noteBgQueueChanged()`, right
after the push) and the files whose run:: record says working
(`syncFileRuns(projectId, paths, info)`, `info[path] = { owner, filename }` from the
record, with the optional `ChatHost.recheckFileRuns(projectId, paths)` to re-read those
records). A run of the signed-in user's own whose browser chain was lost is closed as an
error once its queue is idle. With
the batch reads the engine follows `bgTaskQueue` with or without a chat view, so a host's
own poller of that queue stands down while `ChatSession.followsBackgroundQueue()` is true.
Items sent under another identity (signed out, another account) are left as they are
until that user signs in again. Both chat views show those two states in the same words,
"Reconnecting..." and "Sign in to see the latest answers." (class `bq-chat-status`).
A page that draws indexing state from the background queue without a chat view (a
files page) watches it on the same chain: `ChatSession.watchIndexQueue({ identity,
wantsConfirm, runsOpen, recheckRuns })` reads it at once, on every return, on a status
message about it, every 8 seconds while it holds work and every 2.5 seconds while the
page waits for a second look, and puts the answer in `state.indexQueues[projectId]`
(`stop()` when the page goes). `awaitIndexingDrained` reads the queue the same way.

## OAuth & redirects

BunnyQuery connects to your AI agent through an MCP OAuth server
(`mcp.skapi.com` in production, `mcp-dev.broadwayinc.computer` when
`dev: true`). After authorization, the OAuth server redirects back to **the current
host page**: BunnyQuery reads the `?code=…&state=…` parameters, completes the
exchange, and cleans them from the URL automatically. No dedicated callback page is
needed; just make sure the page that hosts the widget is a stable, reachable URL.

Once granted, the connection is kept alive **silently**. When the stored grant
ages out, BunnyQuery refreshes it through the OAuth `refresh_token` flow with no
redirect, so an embedded widget never yanks the host page away mid-chat. It also
refreshes on tab focus when the grant has aged out, because returning to a
backgrounded tab after the grant expired would otherwise disconnect the next
message. Nothing on return waits for that refresh: the chat reads its answers with
the skapi sign-in alone. The full redirect is only a
boot-time fallback for when the silent path cannot refresh.

## Notes

- The widget fills its mount element. Give that element a real height (e.g.
  `height: 100dvh`) or it will collapse.
- File and folder uploads are stored in your Skapi project's database storage and
  served from a temporary db-CDN URL (`hostDomain`); links in chat refresh on expiry.
  Links a background **indexing** pass carries are re-minted server-side
  immediately before the upstream call (`_skapi_file_urls`), so a pass that waits
  days behind a bulk upload never hands the model a dead URL. Chat-message links
  are not re-minted; a chat turn waits for the indexing queue to drain instead.
- The number of files attachable to a single message is capped, and beyond a
  point the chips collapse into a "...(n) more" pill rather than being rendered.
  Very large batches belong on a dedicated upload page, not the chat composer.
- When your service database is frozen, the attach button and drag-and-drop are
  hidden for non-admin users, mirroring the backend's own upload gate, so there
  is no upload path that fails only at the end.
- The agent shown in the header (`BunnyQuery · <project name>`) reflects the project
  configured for your Skapi service.
