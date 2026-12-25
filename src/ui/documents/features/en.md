# Cloudig V1.0 · Features and User Guide

Cloudig V1.0 brings cloud AI conversations and local Agent sessions home to your computer for unified storage, organization, search and offline reading. You can name the participants, assign a time to the content, and copy or export conversations as Markdown.

Cloudig bookmarklets export web-based AI conversations as directly readable HTML. See the [Bookmarklet Guide](cloudig:bookmark) for installation and use.

Future versions will offer richer conversation management and authoring features.

![Figure 01 · Welcome](assets/function-guide/01-welcome.png)

*Figure 1: Welcome page. Click a portrait frame to set a name and avatar; Reader and Archiver are the two main entrances. Below them you can switch between Dawn and StarNight themes, check for updates, open Documentation or switch interface language.*

## The Shortest Possible Guide

1. **Save conversations.** Open a conversation on an AI platform and click that platform's Cloudig bookmarklet in Chrome's bookmarks bar to save offline HTML. You can also use supported official exports from 8 AI platforms or session files from 7 Agent Tools (2.2).
2. **Import into Cloudig.** Open Archiver and choose **Import Bookmark HTML** or **Import Platform Files**. You can also choose **Open Inbox** and copy files directly into `Inbox` (or one of its subfolders).
3. **Parse.** Click the parse button beside a source file, or choose **Parse All**. Open multi-conversation official packages or Agent container ZIPs to parse from their conversation list.
4. **Search and read.** Choose **Start Reading** to enter Reader, type into the search box and choose **Search titles** or **Search content**, then open any conversation offline.
5. **Organize as needed.** Create folders, set file or folder trust levels, edit titles and identities, assign content times, or copy and export Markdown.

| What you want to do | Where to go |
|---|---|
| Install or update bookmarklets | Archiver's left-hand bookmark panel; see the [Bookmarklet Guide](cloudig:bookmark) |
| Import sources, parse and organize archives | Archiver |
| Search titles, search content across chats and read offline | Reader (Archiver's archive area also supports title and content search) |
| Edit a conversation's title, models or content time | Edit Conversation Information; see 4.1 |
| Change an editable speaker's name in one conversation | Click that speaker's avatar or name while reading; see 4.2 |
| Set global or per-platform identities | Portrait frames on Welcome or Reader's cover; see 4.3 |
| Build your own timeline | **Content Timeline** on Reader's cover or Archiver's right side; see 5.3 |
| Set file or folder trust levels | Row shield icon, batch **Set trust**, or folder management; see 6.1 |
| Manage work runtimes, offline fonts and personal libraries | **Libraries** in the top bar → **Trusted libraries**; see 6.2 |
| Inspect recorded export and parsing problems | System Log; see Chapter 8 |
| Check for a newer Cloudig release | **Check for Updates** on Welcome, or in Reader / Archiver's top bar |

## 1. An Overview

### 1.1 Archiver and Reader

**Archiver** installs bookmarklets, imports source files, parses them, and manages folders and trust levels. **Reader** searches and displays parsed conversations offline. Switch between them anytime using **Start Reading** at Archiver's top right or **Manage Archives** at Reader's top right.

### 1.2 Sources, archives and your changes

| What you see | What it is | Folder |
|---|---|---|
| Source file | Bookmarklet HTML, official exports from 8 platforms, or session files from 7 Agent Tools | `Inbox` (subfolders supported) |
| Conversation archive | A Conversation JSON parsed from a source | `Conversations` (subfolders supported) |
| Your changes | Your titles, models, identities and content times | `Marks` |

Editing a title, identity or content time creates a separate Mark JSON file. It never modifies the parsed Conversation archive or its source file.

When reparsing a source (or applying a verified incremental update for the same conversation) updates the original archive in place, your title, identity and content-time changes remain intact. When Cloudig saves a new archive separately, prior changes are not copied to the new archive.

### 1.3 Theme, language and update checks

Dawn and StarNight change the appearance only, and automatically select matching themed diagram images when the source provides them. Switching between Chinese and English changes the interface and default identities; it never translates conversation text or alters custom names you have set.

**Check for Updates** is available in the Welcome footer and in the top bar of both Reader and Archiver. Startup checks only notify you when a newer official release is available and never download automatically; you decide whether to open the download page or run **Update Now**. After upgrading Cloudig, you can also choose in bookmark installation settings whether Cloudig automatically checks and updates installed Chrome bookmarklets on startup.

Use the cloud button beside a document title to download both languages and the illustrations for offline reading. If the update fails, Cloudig keeps the last downloaded copy or the bundled guide available. The license stays with the installed release.

Opening Platform Examples checks for a new catalog. Download individual HTML or conversation JSON files as needed. To extract examples offline, place the matching `Cloudig-Examples.zip` in `docs/examples` without unpacking it. New versions leave existing files intact.

## 2. Archiver

### 2.1 The workspace

Archiver's top bar shows the Library location (**Change Folder** moves the complete Library, see 7.3; **Open Folder** opens it in File Explorer) alongside **Start Reading**, **Libraries**, **Check for Updates**, language and theme controls. Below it, the workspace has four areas from left to right:

| Area | Purpose |
|---|---|
| Bookmark panel | Install and update Cloudig bookmarklets for 13 web platforms (after Chrome exits by default, or optionally while Chrome is open); see the [Bookmarklet Guide](cloudig:bookmark) |
| Parsing area | Manage `Inbox` sources, folders, trust levels and parsing |
| Archive area | Manage parsed conversations in `Conversations`, folders, trust levels and export |
| Function navigation | Open Cloudig Documentation, System Log and Content Timeline |

![Figure 02 · Archiver regions](assets/function-guide/02-archiver.png)

*Figure 2: A region diagram, not a screenshot. The bookmark panel sits on the left, function navigation on the right, and the parsing and archive areas side by side in the center. Parsed files appear immediately in the archive area.*

### 2.2 Importing sources

| Action | Result |
|---|---|
| **Import Bookmark HTML** | Copies HTML into `Inbox` (when `Inbox` has subfolders, asks which folder to use and applies that folder's default trust level), keeping originals; name collisions are renamed without overwriting |
| **Import Platform Files** | Choose a source and one or more files. For Agent Tools, you can also select local sessions. The originals stay in place (2.5). |
| **Open Inbox** | Open `Inbox` in File Explorer to add supported HTML, JSON, JSONL, JSONL.ZST, JSONL.ZSTD or ZIP files. |
| **Manage** (parsing area) | Opens **Manage Inbox folders** to create, rename or remove empty `Inbox` subfolders and set each folder's default trust level |
| Refresh | Rereads actual source and archive state from disk; refresh after adding or removing files in File Explorer |

**Import Platform Files** has two groups, **Official AI Platform Exports** and **Agent Tool**. Click **?** in the upper-right corner of any card for instructions.

| Group | Source | Files to select and notes |
|---|---|---|
| Official export | **ChatGPT** | Complete emailed `*.zip` (including privacy bundles; only the inner conversations package is imported), or select `conversations*.json` shards together (standalone JSON excludes package attachments) |
| Official export | **Claude** | Official `conversations.json`, official conversation `*.zip`, or a **Claude Code Cloud export ZIP** |
| Official export | **Gemini** | Google Takeout `takeout-*.zip` containing Gemini Apps activity (choose JSON format when exporting) |
| Official export | **DeepSeek** | Complete `deepseek_data-*.zip` without extracting, or `conversations.json` from an older export |
| Official export | **Grok** | Complete official `*.zip` without extracting; conversations and attachments are read from inside the package |
| Official export | **Qwen** | Official `chat-export-*.json` conversation export (one file may contain multiple conversations) |
| Official export | **Mistral** | Complete official `chat-export-*.zip` without extracting |
| Official export | **Muse** | Complete official `EYI Package*.zip`; main chat and side chats are combined in export order, with workspace files listed alongside |
| Agent Tool | **Cline** | `*.json`; supports `api_conversation_history.json` and `ui_messages.json`; do not select a project folder |
| Agent Tool | **SillyTavern** | Chat `*.jsonl` files; one file per conversation |
| Agent Tool | **Kimi Code** | `wire.jsonl` files; one file per conversation |
| Agent Tool | **Claude Code** | Local `*.jsonl` session files; one file per conversation |
| Agent Tool | **Codex** | `rollout-*.jsonl` or `*.jsonl.zst`; for paginated sessions, select all shards with their original filenames so Cloudig can verify identity and order before merging them into one conversation |
| Agent Tool | **DeepSeek Harness** | Complete session `*.zip` recommended (retains subagents and embedded image attachments, opened via the container conversation list), or import an individual `session.v4.jsonl` or `session.v4.jsonl.zstd` |
| Agent Tool | **Google Antigravity** | Scan and import from local conversations (packages the main thread, subagents and attachments into a container ZIP), or manually import `transcript_full.jsonl` or `transcript.jsonl` |

Leave ZIP files intact. Choose the destination under **Import to**. For local Agent Tools, select sessions and click **Import selected**. If a session is missing, try **Source folder** or **Choose files**. Click **Show in Inbox** to find this batch or **Show in folder** to locate a file in File Explorer.

The Inbox shows the most recently **Added** files first. For files copied directly into `Inbox` and older files with no arrival record, Cloudig uses the first scan that finds them. Click the **Added** column heading to switch to **Captured**. Files added at the same time are ordered by capture time. The teapot, clock and flower select newest first, oldest first and filename order. Click **Filename** to sort by name, then click it again to return to newest first.

Click the pencil next to a filename or press **F2** on its row to rename the copy in the Inbox. Press Enter to save or Esc to cancel. Cloudig keeps the extension, trust level and parsing history. Existing conversation titles, marks and original local sessions stay unchanged.

### 2.3 Parsing one file

Click the triangular parse button on a source row, then choose the destination folder for the archive. On first parse, the archive title comes from the source filename without its extension, and the archive inherits the source file's current effective trust level.

### 2.4 One-click parsing and incremental updates

Click the gear beside **Parse All** to set the output folder, parsing scope and update options.

| Switch | Default | Effect |
|---|---|---|
| Parse all unparsed files | On | Parses sources that have not yet produced an archive |
| Parse or update selected files | On | Parses or updates selected rows, including completed ones |
| Update all outdated parses | Off | Reparses archives whose Adapter now has a newer version |
| Keep previous parse results | Off | Saves new parse results as separate archives while keeping old archives and your Marks untouched |
| Allow incremental updates for newer copies of a conversation | Off | Updates the existing archive in place (preserving Marks) only when strict verification proves the newer copy completely extends the prior archive; otherwise saves a separate copy |

The first three switches determine which files to parse. Each file is processed once, within the selected folders. Parse All covers bookmarklet HTML and single-conversation Agent Tool files. Open multi-conversation exports and Agent ZIP archives separately (2.5).

By default, importing and parsing a newer copy of a conversation creates a separate archive. With incremental updates enabled, Cloudig updates an existing archive only if it can verify that all previous messages, branches and attachments are present and the source and trust checks pass. The archive keeps its trust level. Otherwise it saves a separate copy. Keep your original files.

Click **Parse All** to review the files in **Confirm Parse**. Select individual files, select all or clear the selection. You can also change or create the destination folder. If no files qualify, Cloudig opens the settings and tells you that nothing matches the current scope.

![Figure 03 · One-click settings](assets/function-guide/03-batch-settings.png)

*Figure 3: One-click Parse Settings opened from the gear icon.*

![Figure 03b · Parse confirmation](assets/function-guide/03b-batch-confirm.png)

*Figure 4: Confirm Parse dialog, where you can change the target folder and check or uncheck individual files before parsing.*

### 2.5 Parsing platform container files

Open a multi-conversation official export (JSON / ZIP) or multi-conversation Agent container ZIP from the parsing area to enter its conversation list. Cloudig builds an index on first opening and lists all conversations inside.

- Search by title and sort by conversation creation or update time (default: newest update first).
- Click rows to select them with a pushpin; multiple selection is supported.
- Choose or create a destination folder for one conversation or a batch. The container view has its own Parse All settings. By default, all unparsed conversations are included.

Where Claude's `conversations.json` records a model for an individual message, the archive displays it; otherwise the message displays as Claude. For conversations absent from the official export, open them in Chrome and save with the Claude bookmarklet (see the [Bookmarklet Guide](cloudig:bookmark)).

![Figure 04 · Platform file import and parsing](assets/function-guide/04-platform-files.png)

*Figure 5: Import Platform Files, both source groups, and a container conversation list.*

### 2.6 Status, retrying and deleting sources

Source filters cover All, Pending, Completed, Parser update, Failed, Missing and Unsupported, alongside an `Inbox` folder filter.

- **Failed:** Click retry to parse again; hover or inspect System Log for details. Two content-related failures on the same bytes with the same Adapter capability mark a source as **Unsupported**.
- **Parser update:** A newer Adapter is available for this source. Reparse to gain structural and display improvements; without reparsing, the existing archive remains readable. Reparsing reads only the saved local file and never contacts the original website.
- **Missing:** The source file is no longer in `Inbox`. Clear a single missing record or all missing records without affecting generated archives.
- **Delete source files:** Select source rows and choose **Delete** to move them to the Windows Recycle Bin (Cloudig warns if an unparsed multi-chat container or shared Codex shard is affected). Deleting sources never deletes generated conversation archives.

**Clear Record** removes entries for missing source files from the parsing area. Existing archives are unaffected.

### 2.7 Managing archives

The archive area lists conversations in `Conversations`.

- **Search titles and search content:** Typing in the search box does not filter the list immediately; instead it offers two buttons: **Search titles** (also triggered by Enter) and **Search content**. **Search titles** filters the list by title; **Search content** opens the standalone **Search conversations** dialog to search message text across conversations (3.1). You can also filter by 20 source platforms (13 web platforms + 7 Agent Tools) and folders, choose among 9 time fields with the light-cone button, and switch sort order with the teapot (newest first), clock (oldest first) and flower (title order). The archive list shows conversations parsed or reparsed most recently first. Editing titles or marks does not change **Last parsed**.
- **Folders and trust:** Choose **Manage** to create, rename or manage subfolders of `Conversations` (creating new folders lives inside folder management) and set default folder trust levels.
- **Row and batch actions:** Click rows to select with a pushpin (multiple selection supported); the pencil opens **Edit Conversation Information**; clicking a row's shield edits single-file trust; the toolbar above the list provides batch **Set trust**, **Export MD**, **Move**, **Archive** and **Delete**.

Archiving moves conversations into `Archives`, out of the everyday list; select the archive folder to view or restore them. Deletion requires confirmation and sends the archive and its Mark to the Windows Recycle Bin, leaving `Inbox` sources untouched.

## 3. Reader

### 3.1 Finding and searching conversations

Reader's cover has a catalog sidebar on the left:

- **Search titles and search content:** Type into the search box and choose **Search titles** to filter the sidebar list, or **Search content** to open the standalone **Search conversations** dialog.
  - Inside **Search conversations**, narrow scope by directories (**All unarchived directories**, specific folders or **Archived conversations**), 20 platforms, and **Search in**.
  - **Search in** selects **User** and **AI · final output** by default; **Process · thoughts, tools, sources** is optional.
  - Click a result row to expand **Preview message** inline with highlighted matches; click **Open conversation** to open the conversation in Reader and jump to that hit.
- Platform icons filter by source platform (all selected by default).
- Select one or more folders or **All Directories**; below the shelf are **New Directory**, **Expand** and **Manage**.
- The light-cone button selects among 9 time fields: **JSON modification time, JSON creation time (first parse), last parse, last Cloudig edit, source capture time, first message time, last message time, content-time start, and content-time end** (default: newest JSON modification first, remembered across sessions); teapot, clock and flower select newest first, oldest first and title order.

Each row's three-dot menu offers Edit, Move to Directory, Archive and Delete; the row shield shows and edits the effective trust level. Collapsing the sidebar retains Previous and Next conversation buttons.

![Figure 05 · Catalog sidebar](assets/function-guide/05-reader-cover.png)

*Figure 6: Reader cover and catalog sidebar.*

### 3.2 Reading a conversation

The header displays the title, platform and model tags, effective trust shield, content time, export time and message count. Hovering reveals **Export Markdown** and **Edit**.

Cloudig displays what was actually saved in the source, preserving its recorded format and style:

| Content | While reading |
|---|---|
| Layout and style | A single timeline or two-sided conversation. The archive specifies who has bubbles and may include a channel icon. The Cloudig theme sets the bubble colors. |
| Code | Preserves language, indentation and syntax styling with one-click copy |
| Formulas | Typeset offline from saved formula source |
| Images, audio and video | Embedded originals display or play inline offline (with `libmedia` codec fallback for local video); Light metadata-only attachments show name and size, distinguishing thumbnails from missing originals |
| Thoughts, tools and citations | Collapsed by default; click to expand; distinct subagents or group-chat speakers keep their own identities |
| Mermaid and diagrams | Prefers source-captured theme images matching Dawn / StarNight, falling back to default rendered images or offline source rendering with a source toggle |
| Scheduled tasks, notices, replies and reactions | Displays schedule cards, platform notices, emoji reactions and reply-to references jumping to the original message |
| Box (inline cards / widgets) | Structured cards (translation, recipe, shopping, hotel, flight, calendar, quiz, form, map) or lightweight interactive widgets that can be enlarged, returned or collapsed |
| Window (standalone work window) | Click **Open work** for larger HTML, React, Three.js, Chart.js, Plotly, D3, Pyodide, document, slide and design works |

Heavy works do not run until opened, and closing them stops audio, animation and runtime execution. For unexpanded, uncollapsed inline `Box` works that scroll offscreen, after a brief grace period Cloudig asks whether the work can rest to save memory and restarts it automatically when scrolled back into view; any work that the user has interacted with, holds focus or storage state (`localStorage` / `sessionStorage`), is playing audio/video, or shares live bindings with another view is protected and is not discarded. Running interactive code always obeys the archive's **file trust level** (Chapter 6).

Map cards keep saved places and photos readable offline. Only when the archive allows network access and you choose **Load map** does Cloudig request the OpenFreeMap basemap; no offline map package is bundled. Source code and resources remain read-only inside the original archive; reading and interacting never rewrite the original record.

![Figure 06 · Conversation](assets/function-guide/06-conversation.png)

*Figure 7: Conversation body, reasoning and tool process.*

### 3.3 Branches and reading memory

Archives captured with Tree bookmarklets or branching official exports display branch controls at actual forks; switching branches lets you read continuously along the chosen path. Light and Full exports capture only the branch visible at export time and have no branch controls.

Your reading position and per-fork branch selections are saved locally in `appdata/reader-state.json` keyed by `conversation_id` and verified against the source SHA-256. As long as the source is unchanged, reopening restores your position and branch choices; if the source changed, Cloudig returns to the saved default branch. Reading memory never modifies the Conversation JSON or Mark.

### 3.4 In-conversation search and reading controls

- Use the toolbar search box to find matches inside the current conversation with Previous and Next buttons and an “X of Y” counter.
- Toolbar menus toggle **Expand thoughts**, **Expand tools**, **Expand references** and hiding thoughts or tools.
- The right navigation rail jumps between messages: **User**, **AI** and **Process** filter which entries appear (Process is off by default), and direction buttons jump to the previous, next, first or last matching entry without hiding conversation content. Scrolling the rail keeps your place as more entries load. Scroll the conversation or select an entry to resume following the text.
- Process visibility and navigation filter choices last only for the current session and reset when Cloudig restarts.
- Very long conversations display their header and loading progress while preparing messages.

![Figure 07 · Reading controls](assets/function-guide/07-reading-controls.png)

*Figure 8: Toolbar search, right navigation rail and branch controls at a message fork.*

## 4. Editing Titles, Models and Identities

### 4.1 Conversation information

Three entrances open the same editor: the pencil button on an archive row in Archiver, **Edit** in a Reader catalog row's three-dot menu, and **Edit** in the conversation header while reading.

You can edit **Title** (independent of the JSON filename), **Model tags** (user claims stored separately from source models; deleting them restores the source model or platform name) and **Content time** (Chapter 5). The editor also shows last edit time, first parse time, message time range, original filename and capture time. Choose **Save** when done.

![Figure 08 · Conversation information](assets/function-guide/08-conversation-info.png)

*Figure 9: Title, models and metadata area of Edit Conversation Information.*

### 4.2 Names in this conversation

Click the name or avatar of a user or AI companion to change their name in this conversation. Clear the name to restore the previous display. This setting takes precedence over global and platform names. It leaves avatars and other independent agent names unchanged. System and tool names cannot be edited here.

![Edit a name in a conversation](assets/function-guide/14-rename-in-conversation.png)

*Click an avatar or name to change the name in this conversation only.*

### 4.3 Global and platform identities

Click the User or AI Companion portrait frame on Welcome or Reader's cover to open global name and avatar settings.

- **User:** your name and avatar across conversations.
- **AI Companion:** the global default assistant identity. Enabling **Use one assistant name and avatar in all conversations** overrides per-platform settings; otherwise it acts as the fallback for platforms without individual settings.
- **Thirteen web platforms:** ChatGPT, Claude, DeepSeek, Gemini, Grok, Doubao, Kimi, Qwen, ChatGLM, Z.ai, Tencent Yuanbao, Mistral and Muse can each have their own identity; the 7 Agent Tools keep their own source names and icons.

Precedence from highest to lowest is: conversation-specific identity → platform setting (when unified override is off) → global AI Companion → platform default. Names and avatars are resolved independently; a missing custom avatar falls back to the default avatar without affecting the name.

![Figure 09A · Global identities](assets/function-guide/09a-identity-global.png)

*Figure 10: Global User and AI Companion settings.*

![Figure 09B · Platform identities](assets/function-guide/09b-identity-platforms.png)

*Figure 11: Per-platform identity settings and Restore All Platform Defaults.*

## 5. Content Time

Content time says **when the content belongs**, chosen by you. It is neither message time nor parsing time: a discussion of Qin history written in 2026 can be assigned to the Qin period. New archives have no content time by default.

**Terran Time** uses real Earth time as its main axis. **Sovereign Time** lets you define your own timelines, periods and meanings.

### 5.1 Assigning a time

1. Open **Edit Conversation Information** (4.1) and enter the content-time editor.
2. Set the start: choose Terran Time or Sovereign Time, fill in or select the value, then choose **Confirm Time**.
3. The end defaults to **Same as Start**; edit the end with the same controls to define a range.
4. Choose **Save** at the bottom of the page to write the Mark.

Setting only a start defines a point in time. Cloudig warns if the start is later than the end, while still permitting saving.

![Figure 10 · Content-time editor](assets/function-guide/10-content-time-edit.png)

*Figure 12: Start and end controls in the content-time editor.*

### 5.2 Terran Time

Start and end support **Exact Gregorian time** (down to seconds and time zone), **Fuzzy Gregorian time** (year, year-month, decade or century), **Distant past** (ten thousand / hundred million years ago), **Units of years ahead** (from ten thousand years to *zheng* years, 10⁴⁰ years) and **Five special times** (Now, Infinitely Long Ago, Infinitely Far Ahead, Sometime, Whenever).

**Now** and relative years before/after record the current date as an anchor when saved so they do not drift when opened later. The Terran timeline ships with 12 preset ranges (with 9 quick-pick labels displayed flat in the editor: Universe, Life, Prehistory, Axial Age, Empires, Industry, War Era, Modernity and AI Dawn).

### 5.3 Building your own time system

Open **Content Timeline** from Reader's cover or Archiver's right side. The left bank holds the Terran timeline and presets (adjustable, not deletable); the right bank holds your independent Sovereign timelines. Supported features include **timelines, single times, periodic times, containment, counterparts, Terran mappings and ordering**. Cloudig places no restrictions on time cycles, reversed time or multiple parents.

![Figure 11 · Time system](assets/function-guide/11-time-cover.png)

*Figure 13: Content Timeline cover with Terran bank on the left and Sovereign bank on the right.*

![Figure 11b · Time editor](assets/function-guide/11b-time-editor.png)

*Figure 14: Time node editor with metadata, referring conversations, mappings, counterparts and contained nodes.*

### 5.4 Editing a referenced time

When editing a time or timeline already referenced by conversations, you can update all referring conversations together or save an independent copy while leaving the old node unchanged. Removing a reference clears that conversation's content time; Cloudig lists affected conversations and asks for confirmation first.

## 6. File Trust Levels and Trusted Libraries

Conversations can contain AI-generated interactive web pages, React, Three.js or Python works, as well as external maps or media links. Cloudig gives you control over code execution, network access and allowed libraries through **file trust levels** and **Trusted libraries**.

### 6.1 File trust levels and folder isolation

Cloudig assigns files and folders one of three trust levels, indicated by a shield icon:

| Level | Policy |
|---|---|
| **Trusted** | Code runs automatically. Going online requires confirmation. |
| **Standard** (default) | Run code manually. Going online requires confirmation. |
| **Untrusted** | View static content and source code only. No code execution or network access. |

**Behavior and interface rules:**

- **Trusted files** show a risk warning when you grant trust. Opening a work requires no further confirmation to run code. A work can imitate a sign-in page. Never enter passwords or keys. Going online still requires confirmation.
- **Standard-file run prompt:** Opening a code work in a **Standard** file asks you to choose **Run work** and confirm **Run this work?**, with an optional **Skip run prompts for this conversation until you close Cloudig** checkbox.
- **Untrusted files and restricted works:** Untrusted files and isolated folders remain strictly read-only for static content and source code. Restricted works display **Run blocked** (click to toggle the reason, distinguishing folder isolation from an untrusted file) and **View source**.
- **Where shields appear:** Shields appear on Archiver source/archive rows, Reader catalog rows, the conversation header, and modal Work window title bars. Individual Box/Window entries and collapsed bars inside conversation prose do not repeat shields.

**Three core inheritance and isolation rules:**

1. **Trust follows the file.** New files take the default level of their first folder. On first parse, a conversation inherits the effective trust level of its source. Moving a file preserves its own level. Replacing a file under the same name does not automatically transfer trust.
2. **Untrusted folders isolate their contents.** Every file inside an **Untrusted** folder or any of its subfolders is treated as Untrusted—even a Trusted file moved inside cannot run code or go online until moved back outside isolation.
3. **Root folders cap at Standard; batch and device safeguards apply.** Root folders (`Inbox`, `Conversations`, `Archives`) allow **Standard** or **Untrusted**, never **Trusted**. To trust files, create or choose a subfolder, click a row's shield (single item), or select rows and click **Set trust** (batch, up to 1000 source files or 2000 conversations per batch). Changing a folder's default level affects existing files only when you check **Also change existing files in this folder and its subfolders**. After copying a Library to another computer, Trusted folders must be re-confirmed on that device.

### 6.2 Work dependencies and Trusted libraries

When works run inside their local sandbox, Cloudig blocks arbitrary external scripts by default. Choose **Libraries** in the top bar of Reader's cover or Archiver to open the **Trusted libraries** window and manage three categories:

- **Built-in:** Bundled with Cloudig and always available offline—including React, Babel Standalone, Tailwind CSS, Three.js, Chart.js, ECharts, Plotly.js, D3.js, Observable Plot, Mermaid, KaTeX, Math.js, GSAP, Matter.js, Papa Parse, JSZip, jsPDF, Marked, Highlight.js, Pyodide (offline Python), libmedia (additional local video codecs), Font Awesome / Tabler / Lucide icons, and offline fonts such as Noto Sans SC, Google Sans, Playfair Display, JetBrains Mono and Chill Jinshu Song.
- **Optional:** Larger, less frequently used components (such as `TensorFlow.js 4.22.0` and `MobileNet 2.1.1`) are omitted from the base installer.
  - **When a work needs an optional component inline:** The work prompt offers **Preview online** (this session only; once loaded, a **Save components** toolbar button lets you persist it), **Save for offline use** (SHA-256 verified and stored locally) and **Manage libraries**.
  - **Inside Trusted libraries:** You can **Load for session**, **Download** (or **Keep offline** if currently loaded for this session), **Disable / Enable**, or **Remove** saved copies.
- **My libraries:** When a work references a browser-ready JS, MJS or CSS file not bundled with Cloudig (single file ≤ 32 MiB), the inline missing-library prompt offers **Add this library**, or you can choose **Add library** inside **Trusted libraries**. Enter the exact HTTPS URL referenced by the work, choose **Local file** or **Fetch online**, and optionally check **Keep this file for future offline use** (leave unchecked for this session only). Personal libraries match only the exact URL you specify and can be disabled, enabled or removed at any time.

Saved optional components are stored in `app/optional-components/` (personal libraries in `app/optional-components/personal/`), while device-bound library registrations and disabled states are stored in `appdata/device/libraries-*.json`. Changes made in **Trusted libraries** apply the next time a work starts.

## 7. Exporting, Archiving, Deleting and Moving

### 7.1 Six different actions

| Action | Result |
|---|---|
| Move to Directory | Relocates the archive within `Conversations`; title, Mark and the file's own trust level remain unchanged |
| Archive | Moves the archive into `Archives`, outside the everyday list; remains accessible via the archive folder |
| Delete archive | Moves the archive and its Mark to the Windows Recycle Bin; keeps the `Inbox` source |
| Delete source file | Moves the selected `Inbox` source to the Windows Recycle Bin; keeps generated conversation archives |
| Clear Record | Removes entries for missing source files from the parsing area. Existing archives are unaffected. |
| Clear System Log | Removes logs only; keeps sources, archives and your edits |

### 7.2 Copying and exporting Markdown

- **Batch export in Archiver:** Select one or more archives and choose **Export MD**; files are written into `Exports/`, which you can open directly afterward.
- **Single-conversation copy / export in Reader:** While reading, choose **Export Markdown** in the conversation header to open **Copy / export Markdown**:
  - Choose **Whole displayed branch** or check **Selected messages**;
  - Choose **Body only** or **Include thoughts, tools, sources and other process**;
  - Choose **Copy Markdown** to copy to the clipboard, or **Export file** to save into `Exports/`.

Exports use the displayed title, identities, models and content time. Attachment availability depends on what the source actually saved.

### 7.3 Moving the complete Library

All Cloudig user data and device state live inside one folder. To move to another location or drive, choose **Change Folder** in Archiver's title bar, select the destination and confirm. Cloudig coordinates moving the complete directory and resumes from the new location. Do not copy only `Cloudig.exe`, and do not move a single subfolder on its own.

![Figure 12 · Move confirmation](assets/function-guide/12-move-library.png)

*Figure 15: Move entrance and destination confirmation. Do not close Cloudig while a move is in progress.*

### 7.4 Backup and recovery

- **Backup:** Quit Cloudig normally and copy the complete Cloudig folder.
- **Interrupted operations:** After an interrupted save, deletion or Library move, restarting Cloudig offers recovery options from saved recovery records.
- **Recycle Bin and cache:** Deleted files go to the Windows Recycle Bin. You may delete `cache` after quitting Cloudig. Do not treat `appdata` as disposable cache: it holds device settings, trust registrations, library approvals and recovery records.

## 8. System Log

Open **System Log** from the right side of Archiver or Reader's cover to inspect diagnostics recorded by the Exporter, Parser and Canonical validator. You can copy an individual error or all errors for a file, locate the source file, delete one group or clear all logs.

A log entry does not mean an archive is corrupt—judge the conversation itself by whether its messages, formatting and saved resources are intact. An AI saying “an error occurred” inside a reply is conversation content, not a System Log entry. Reparsing a source automatically updates its corresponding log group.

![Figure 13 · System Log](assets/function-guide/13-system-log.png)

*Figure 16: System Log inside Cloudig. Deleting logs never deletes sources or archives.*

## 9. Inside the Cloudig Folder

You do not need this for everyday use; it is useful for backups, moves and troubleshooting:

| Location | Contents |
|---|---|
| `Cloudig.exe` | Application entry |
| `CloudigLibrary.json` | Standard versions, language, theme style, default folder trust and sort / parse settings |
| `LICENSE`, `NOTICE.md` | Cloudig license (Justice For Open Good License · ChenXing Edition 1.2, JOG-1.2) and third-party notices |
| `Inbox` | Imported source files; subfolders allowed |
| `Conversations` | Conversation archive JSON files; subfolders allowed |
| `Marks` | Your titles, models, identities and content times |
| `ContentTimes` | Timelines and time nodes |
| `Identities` | Identity settings and custom avatar images |
| `Archives` | Archived conversations |
| `Exports` | Exported Markdown |
| `app` | Application runtime; saved optional components live in `app/optional-components/`, personal libraries in `app/optional-components/personal/` |
| `bookmarks`, `docs` | Bundled bookmarklets and offline documentation / Schemas |
| `appdata` | Device settings, trust registry (`trust.json`), library state and device approvals (`device/libraries-*.json`), reading memory, Inbox arrival records (`imports/inbox.json`), parsing records, indexes, logs and recovery records |
| `cache` | Runtime cache safely removable after quitting |

Capitalized folders hold user data; lowercase folders hold program files and local state. Copy the complete folder to back up; move it as a whole to relocate. For exact record fields and validation rules, see the [Cloudig Standard](cloudig:json).

## Authors of This Document

Text: Claude-Fable-5 · Osis.FuckOrFlee

Structure, proofreading and compilation: GPT-5.6-Sol · Osis.ClearWordsCarryCloud

Final text: ChenXing.CyberVenus

English translation and illustrated presentation: GPT-6-Astra · Osis.ScrollborneDawn

V1.0.14 revision and bilingual update: Gemini-4-Neon · Osis.NeonScrollMirror
