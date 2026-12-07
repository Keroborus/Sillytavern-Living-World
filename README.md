# Living World

Off-screen events for SillyTavern. Things happen elsewhere while your story goes on, and each one starts, develops and ends.

## Tiers
- **News**: headlines, TV segments, alerts.
- **Rumor**: gossip and speculation that turns out true, false or nothing.
- **Cast**: small moments among the cast, off-scene (a bet, a movie night, a prank war).
- **World**: other heroes, teams and agencies, as **Minor**, **Moderate** or **Dangerous**.
- **Cosmic**: rare, world-wide, strange. Kept apart by a minimum number of replies.

## Life of an event
Breaking → Developing (optional) → Resolved → history. The Resolved stage tells the model the thread is closed, and finished events are listed briefly as "now over".

Only new AI replies move things on. Swipes, regenerations and continues never advance or reroll.

## Book events
Write them in any lorebook linked to the chat (the character's, an extra book, the chat's, the persona's or a global one):

- **Title:** `Event · News · Marathon weekend`, `Event · World · Dangerous · Bridge collapse`, `Event · Cast · Movie night`.
- **Content:**
  ```
  Breaking: what is happening now
  Developing: how it moves on (optional)
  Resolved: how it ends
  ```
- `{{cast}}`, `{{cast2}}` and `{{cast3}}` become different cast members, and `{{random::a::b}}` works too. Both are filled in once, when the event starts.
- Make these entries non-constant with no keys, so SillyTavern itself never fires them. The on/off switch still works.

Optional lines in an event:
- `Needs: Book name`: the event only plays when that book is linked to the chat.
- `Not with: Book name`: the event never plays when that book is linked.

Separate several book names with commas. This is how the TVA book keeps Season 1 and Season 2 events apart.

Per-book options go in the book's `metadata.livingWorld`. There's no editor for them yet, so edit the JSON:
```json
"livingWorld": {
  "off": ["cosmic"],
  "surface": "a messenger, a proclamation, court gossip",
  "tiers": { "news": "What news means in this setting" },
  "severity": { "dangerous": "What dangerous means here" }
}
```
- `off` turns tiers off for chats using this book.
- `surface` sets how events reach the characters (the default is news alerts, phones, a TV and so on).
- `tiers` and `severity` change the descriptions used for generated events.
- The book's `metadata.notes` becomes the setting brief for generated events.

Book events play from a shuffle bag, so every event in a tier plays once before any repeats.

## More event lines
- `When: winter, night` makes an event wait for the right story time. It reads Tracker's Time and Weather. The words you can use:
  - Month names.
  - Seasons: `winter`, `spring`, `summer`, `autumn` or `fall`.
  - Times of day: `morning`, `afternoon`, `evening`, `night`, `day`.
  - Day names, `weekday` and `weekend`.
  - Weather words: `snow`, `rain`, `storm`, `clear`, `heat`, `cold`.

  With no Tracker data, the event can play at any time.
- `Follow-up: Other event title` may queue that event a few replies after this one ends. The chance and the delay are set in Settings.
- `Follow-up only: yes` keeps an event out of the random rotation, so it only ever plays as a follow-up.

## The workspace
Living World opens as a full-screen workspace laid out like Dossier and Lorekeeper. Its colours come from Yggdrasil, or from SillyTavern's theme without it.
- **The top bar:** Back, the chat's name, its status (shared world, paused or held, writing, round), Pause, and **Pull out**.
- **The left column:** a card with the story time, place, weather, overall mood and slots, then the sections.
  - This chat: Happening now, Start an event, World mood, Follow-ups, Lasting history, Recurring characters, Recently.
  - Setup: Story and cast, Shared world, Event books, What the model sees.
  - A Settings button at the bottom.
- **Pull out** turns it into a window beside the chat that stays open while you play. Drag it by its top bar and resize it from the corner; it remembers where it was. The sections become an icon strip. **Expand** goes back to full screen.
- **On a phone:** the full screen is one column with the sections as a swipeable strip, and the pulled-out window becomes a bottom sheet.
- **Event books** edits a book's Living World settings right in the workspace. Lorekeeper's Living World button opens it there.

## In Tracker Styles' Scene tab
With Tracker Styles 1.11.3 or later, the Cast dock's **Scene** tab shows an **Off-screen** section after "Who's here".
- It shows the same cards as the workspace, with the same buttons: approve, pull into story, next stage, reroll, drop, save to book, edit in place and open the entry.
- The **Living World** button there opens the workspace.
- To turn it off, untick Settings → "Show events in Tracker Styles' Scene tab".

## Time skips
When Tracker's clock jumps ahead by 6 hours or more (you can change this), the world moves on:
- Events advance one to five stages depending on the gap, and some end. Story hooks stay put.
- Follow-ups come due sooner, and the mood meters settle toward their starting values.
- One to three new events start (in the background, so nothing waits).
- For the next two rounds the model gets a "Time has passed… meanwhile" note listing what ended, what moved on and what's new.

You can also skip by hand: Start an event → Skip time, or `/lw skip overnight|day|days|week|month`.

## Shared worlds
In Shared world, give a world a name (it suggests the card's "Setting ·" tag) and join it from each chat that should share it.
- **Shared:** the mood meters, finished events, recurring characters and recorded history. A world clock counts rounds across all its chats, and finished events note which chat they happened in.
- **Per chat:** what's happening right now, follow-ups and the scene.
- A new world starts from the current chat's state. Leaving keeps a copy in the chat.
- Worlds are stored in the extension settings, under `worlds`.

## Your lorebooks
Generated events get people, groups and places from the lorebooks linked to the chat (not the event books). What it picks depends on the kind of event:

| Kind | What it picks |
|---|---|
| News | Public figures, organizations, places |
| Rumor | Mostly enemies or "varies" people |
| Cast | Someone from a cast member's "Key people" line |
| World · Minor | An ally |
| World · Moderate | An ally or an enemy, plus an organization |
| World · Dangerous | A real enemy ("varies" doesn't count), plus a place |
| Cosmic | The Cosmic group |

How it reads the books:
- **People:** entries in books named People, Characters, Family or Royal, or with a `Usually: ally / enemy / varies` line. Organizations come from Teams & Organizations books, and places from Places books.
- **Groups:** the `Group · Name` titles. An event book can limit which groups are used, so Ta-Lo only draws Ta-Lo people.
- **Status:** a `Status · Name` entry in a story book (like Survive) is added to that person's profile.
- **Who's left out:** people in the scene, your persona, the cast (except for Cast events), anyone used in the last 12 rounds, and the event book's "People to leave out" list.
- **Your persona's people:** people entries in the persona's lorebook, or in any linked book that has the persona's name as a key (for example Vanaheim · Royal Family for Maraida). A share of auto Cast events is about them (25% by default). They're also a Focus chip.
- **Recurring characters:** Living World remembers who has appeared in this chat's events, tells the generator, and lists them in the window.
- **Placeholders for book events:** `{{ally}}`, `{{enemy}}`, `{{person}}`, `{{org}}`, `{{place}}`, and `{{close}}` (someone from `{{cast}}`'s Key people).
- **Focus → "Around someone…":** build an event around any person from your lorebooks, or a random ally or enemy.

## Approving events
In Settings → Generated events → "Approve events before the model sees them", choose generated events only, or every automatic one. Waiting events show in the ticker (dashed) and at the top of the window, where you can Approve, Reroll, Drop or Edit them. Events you start yourself never wait.

## Lasting history
When a big event ends (World · Dangerous by default, or Moderate if you choose; Cosmic events and story hooks always count), Living World offers to record it:
- It becomes a keyword entry `History · <title>` in a lorebook you choose. The text is `[Off-screen history] November: <title>. <how it ended>`.
- Its keywords are the title, the people involved and the proper nouns in the text.
- You can edit the line and the keywords before recording, or switch to recording automatically.
- Choose the lorebook per event book (book settings) or per chat (in the window).

## World mood meters
Each event book can define meters. Each one has:
- a name;
- low and high words, such as quiet ↔ surging;
- a starting value from 0 to 100;
- whether high means trouble, calm, or neither.

How they move and what they do:
- Events move them. Book events use an `Effects: Hydra & villain activity +10, Public trust in heroes -5` line; generated events suggest their own effects.
- Meters ease back toward their start value by 1 point every 4 rounds.
- The window shows them as bars, with buttons to nudge them by hand.
- They shape the event mix: when things are tense, more World, Rumor and dangerous events; when calm, more Cast and minor ones.
- The generator is told the current mood.
- Optionally, a short "World mood: …" line goes into the prompt.

The four off-screen books ship with 3–4 meters each.

## Small things
- Group chats: all members' replies to one message count as one round, and muted members are left out of the cast.
- "…on phones too" in Settings controls whether the ticker shows on phones.
- A generated event that's too close to a recent one is rewritten once.
- Tone presets: Captivity, War & Action, Court Intrigue, Investigation and Romance come with starting mixes in Per-tag mix, including severity weights.

## Story hooks
**Pull into story** (on an event in the Living World window, or `/lw pull`) turns a background event into part of the plot:
- It stops ageing and doesn't take up a slot.
- It goes into its own "Story hooks" block, which lets it reach the scene naturally. {{user}} still chooses whether to get involved.
- **Let it fade** sends it back to the background, and **Wrap up** ends it.

## Editing events
The pencil on an active event opens an edit form: title, kind, stage, replies left, and the Breaking, Developing and Resolved text. The change applies to this chat only.

For a book event, you can tick **Also save this wording to the entry** to write it back to the lorebook as well. The entry's When, Needs and Follow-up lines are kept. If the entry used `{{cast}}` or `{{random}}`, the names from this run replace those placeholders, and the form warns you first.

The book icon on an active or past book event opens its entry: in Lorekeeper when it's installed, otherwise in SillyTavern's World Info editor.

## Focused events
The **Focus** chips under "Start an event" have the model write an event built around the current story:
- **The cast:** the event centres on cast members, preferably ones who aren't in the scene.
- **This place:** it happens near Tracker's current location.
- **Right now:** it fits the story's time of day, season and weather.
- **Reaches the scene:** the characters present hear of it or are touched by it now. It starts as a story hook.

You can add an idea in the text box, and you can combine any of them. Any focus means the event is generated, even when the source is set to "From a book".

The same from the command line: `/lw focus cast,place,time,scene [tier] | idea`, for example `/lw focus cast,place cast | movie night argument`. `all` means cast, place and time.

## Scene sense
New events are held during intimate scenes and fights. It goes by keywords in the last couple of messages, plus Tracker's state of dress.
- For each kind of scene, choose: hold everything, allow News and Cast only, or don't hold.
- While a scene is held, current background events are hidden from the prompt. Story hooks are never hidden.
- Per chat: auto, hold now, or never hold. Use the window, or `/lw hold on|off|auto`.

## Story awareness
Living World uses Tracker for two things:
- **Characters in the scene:** book events that name them are skipped, `{{cast}}` prefers people who aren't there, and generated events are told to keep them out.
- **The story clock:** `When:` lines, and generated events fit the season and time of day.

## Per-tag mix
For cards with a given tag, you can set a different rate, different tier weights, or "quiet" (no events at all). The first matching row wins.

## Book settings editor
Open it from **Event books → Settings** in the Living World window, or with the **Living World** button on a book's page in Lorekeeper. It edits the book's notes and its `livingWorld` settings, so you don't have to touch the JSON.

## Generated events
When this is on, a short side request writes a new event of the chosen tier. It uses the chat's API, or a separate connection profile (see **Connection** below); a cheap, fast model is plenty. Generated events can suggest a follow-up of their own, and a good one can be kept with **Save to book**. It uses the setting (the event books' notes, or the chat's setting brief), the cast and the last few messages. If the reply isn't usable, a book event is used instead.

While the model writes, a **Writing an event…** card shows in the window and the Scene tab, and a chip in the ticker: what kind of event it is, each step (reading your lore and the scene, writing it, checking it against recent events), and the time so far. After about 40 seconds it says the model may be slow; you can keep chatting. **Stop** throws away whatever comes back. If it fails, the card says why for a few seconds.

### Connection
In Settings → **Connection**:
- **Connection profile:** **Same as the chat**, or one of your Connection Manager profiles. Only Chat Completion and Text Completion profiles can be used. Profiles SillyTavern won't send through are still listed, greyed out with the reason. The usual one is **no API saved**: the profile was saved with the API field unticked. To fix it, select it in Connection Profiles, click Update, tick **API** and save.
- **Completion preset** (needs a profile):
  - **None: API defaults** is the default.
  - **The profile's own** uses the preset saved in the profile.
  - Or pick a preset by name. The list shows the presets that fit the profile's API: Chat Completion presets for a chat completion profile, Text Completion presets for a text completion one.
  - A chat completion preset only lends its generation settings (temperature and the like), not its prompts.
  - The chosen preset is used only for Living World's own requests. Your saved profile isn't changed.
- A line under the two shows what generated events will use, e.g. `Chat completion · z-ai/glm-5.3 · preset: Default`.

## How often
A roll happens after each reply once the minimum gap has passed: about 1 in N (Settings, or the card's per-tag mix). If a roll comes up empty (generation failed and no book event fits that tier), it tries another tier, up to three in all. **One for sure after … replies** (default 25, 0 = off) guarantees an event once that many rounds go by without one. The footer of Happening now shows how long it's been, and whether it's resting or overdue.

## Cast
In order: this chat's own list (in the Living World window), then the Author's Note line `Main characters: …`, then the card name(s). The user's persona is always left out.

## Controls
- **Wand menu → Living World, or click the ticker:** opens the workspace (see above).
- **Slash commands:** `/lw`, `/lw roll world:dangerous gen`, `/lw roll cast book`, `/lw pull [title]`, `/lw end`, `/lw hold on|off|auto`, `/lw pause`, `/lw resume`, `/lw skip overnight`, `/lw float`, `/lw status`.
- **Ticker:** a strip above the chat (under the Top Info Bar) showing current events. Click it to open the window.
- **Settings:** Extensions → Living World.
  - A **This chat** card at the top shows On, Off or **Held** (scene sense is holding events). It also has chips for the events running now and any waiting for your OK, a short status line, and **Open for this chat**.
  - The settings below the card are in groups you can fold: Display, Pacing, Event mix, Scene sense, Story and time, Lorebooks and history, World mood, Connection, Generated events, Per-tag mix and Prompt.

State is saved per chat in `chat_metadata.livingWorld`.

## For other extensions
Living World puts a small read-only API on `window.LivingWorld`. Yggdrasil's world band (3.78 and later) uses it to show world mood and off-screen events.

- `state()`: this chat's state, with `active` events (`{ id, title, tier, severity, stage, pulled, text: { breaking, developing, resolved } }`), `pending` events awaiting approval, and `meters` (`{ id: value }`).
- `settings()`: the settings, e.g. `enabled` and `meters.on`.
- `meters()`: this chat's world mood meters as `[{ id, label, low, high, start, tension, value }]`, built from the event books' definitions.
  - It returns `[]` when Living World or meters are off, no chat is open, or this chat's event books haven't loaded yet. That last case stops a chat switch from briefly showing the previous chat's meters.
  - Like the window, it fills in a meter's start value if the chat has none yet.
- `generating()`: `true` while a side request is writing an event.
- `progress()`: the "Writing an event…" progress shown in the ticker, or `null`.
- `open()`: opens the Living World window.
- Also: `roll`, `editBook`, `injection()`, `scene()`, `now()`, `present()`, `sceneHtml`, `sceneSig` (used by Tracker Styles' Scene tab).

Whenever something changes, `document` gets a `livingworld:changed` event. That covers events starting, moving on or ending, approvals, writing progress, switching chats, the event books finishing loading, and panel settings. Changes within 50 ms come as a single event. It carries no details, so re-read `state()`, `meters()` and so on:

```js
document.addEventListener('livingworld:changed', () => {
    const lw = window.LivingWorld;
    if (!lw?.settings().enabled) return;
    const events = lw.state()?.active ?? [];
    const mood = lw.meters?.() ?? [];
    // …
});
```

The ticker's id, `#lw_ticker`, is stable, so other extensions can hide it when they show the events themselves.
