# Learning mode v2: lessons and quizzes

Builds on v1 (`2026-11-12-learning-mode-design.md`, commits 3bdab3b and
fddd87b). Code labs are v3.

## Why

The user wants to be able to *use* what they learn ("knowing what a binary
search tree is isn't enough"), for a help desk job now and a longer path
later. v1 gave graded practice scenarios. v2 adds the teaching in front of
them, so a step goes **lesson → quiz → scenario**: learn it, check it, prove it.
The "verified, not guessed" rule from v1 still holds: lessons and quizzes come
from the page the step cites.

## Goals

- **Lesson:** Flow teaches a step out loud. The window shows 3 to 6 key
  points and up to 2 pictures, plus "Based on: <source> ↗".
- **Quiz:** 3 to 5 multiple-choice questions (A to D) and one "explain it in
  your own words" question.
  - **Answering:** the user can click an option in the window *or* say it.
    Both go through one code path that records the choice and checks it
    against the stored key.
  - **Grading:** the app checks multiple choice, so the answer key can't
    drift. Flow grades the own-words answer 0 to 3 with a note. It can be
    spoken or typed in the window.
- **Scenario stays the "prove it" step.** Passing a step still means a
  scenario at 75% or more. Lesson and quiz results show beside it ("Lesson ✓ ·
  Quiz 3/4 · Explain 2/3").
- The user can skip straight to the quiz or the scenario.

## Non-goals

- Code labs, VS Code, "what's this error?" help (v3).
- Spaced repetition or retaking only the missed questions. A new quiz replaces
  the old one.
- Ready-made question banks (approach C, dropped).

## Anti-goals

- A lesson or answer key Flow made up while claiming it came from the source.
  If the page can't be read, the lesson says so in the window ("From Flow's
  own knowledge, couldn't read the source") rather than pretending.
- The window showing the right answer before the user answers.
- Pictures from pages the lesson didn't read.

## Approaches considered

- **A. From the step's source page (picked).** Tavily extract reads the
  cited page's text and images, and Flow builds the lesson and quiz from it.
  This costs one extra web call per lesson.
- B. From Flow's own knowledge, citing the source. Faster, but it guesses, and
  a wrong key teaches something wrong. It's used only as the visible fallback
  when the page can't be read.
- C. Ready-made banks. There are no free, reliable ones, so it was dropped.

## Design

### Data (additions to `learning.rs`, all `#[serde(default)]`, so v1 files load)

```
Step   += lesson: Option<Lesson>, quiz: Option<Quiz>
Topic  += focus: usize        // 1-based step the window's lesson/quiz panel shows; 0 = none
Lesson { from_source: bool, based_on: String /* source url */, points: Vec<String>,
         images: Vec<String> /* image urls */, candidates: Vec<String> /* images the page had */ }
Quiz   { questions: Vec<Question>, explain: Explain, created: String }
Question { prompt: String, options: Vec<String> /* exactly 4 */, answer: usize /* 0..4 */, chosen: Option<usize> }
Explain  { prompt: String, answer: String, points: Option<u8>, note: String }
```

Quiz result is (correct MC count / questions, explain points / 3). It is
derived, not stored.

### Reading the source

`launcher::tavily` posts to `/search` only. It gets split into
`tavily_post(endpoint, body)`, used by both search and extract, keeping
`tavily(body)` as is. The extract call is
`POST https://api.tavily.com/extract { urls: [source_url], include_images: true }`,
which returns `results[0].raw_content` and `results[0].images`.

The page text is cut to 6,000 characters and returned to Flow fenced with
`resume::as_reference`. Image URLs are kept as `candidates` (https only, at
most 12).

### Voice tools

1. `start_lesson { step }`: on the active topic, sets `focus`, reads the
   step's source.
   - **On success:** saves `Lesson { from_source: true, based_on, candidates }`
     and returns the fenced page text plus the numbered image candidates.
   - **On failure:** saves `from_source: false` with no candidates and
     returns "Couldn't read the source; teach from what you know and say so".

   Either way it opens the window.
2. `show_lesson { step, points, images }`:
   - **Checks:** 3 to 6 non-empty points; at most 2 images, each in that
     lesson's `candidates`.
   - **Errors:** a lesson must have been started for that step.
   - **Effect:** saves the points and images, and the window shows them.
3. `show_quiz { step, questions: [{question, options[4], answer: "A".."D"}], explain }`:
   - **Checks:** 3 to 5 questions, each with exactly 4 non-empty options.
   - **Effect:** saves a fresh quiz (replacing any earlier one) and sets `focus`.
   - **Returns:** an instruction to read question 1 with its options and say
     the user can click or answer out loud. The key is never repeated back.
4. `answer_quiz { question, choice }`:
   - **Choice:** "A" to "D", or 1 to 4.
   - **Effect:** records the choice on the focused step's quiz. A question that
     is already answered can't be changed.
   - **Returns:** correct or not, the right option's text, and how many
     questions are left.
5. `grade_explanation { answer, points, note }`:
   - **Records:** the user's own-words answer (what they said, or what they
     typed), 0 to 3 points and a note.
   - **Returns:** the quiz summary, plus "offer the scenario next".

### Window to call

Clicking an option calls the `learning_answer { question, choice }` command.
That command uses the same function as `answer_quiz`, saves the result, and
then, if a call is live, injects a user message into it:
"I picked B for question 2 in the window. That's correct." (or "not correct,
the answer was C"). Flow reacts to it and doesn't call `answer_quiz` again.

Typing the own-words answer and pressing Send calls
`learning_explain { answer }`. That command saves the text and injects "My
answer to the explain question: …" so Flow grades it.

With no live call, clicks still save and show right or wrong. A typed
explanation is saved and the window shows "Flow grades this when you're in a
call".

### Pictures in the window

The CSP only allows `data:` images. The window calls a new command,
`learning_image { url }`, which only serves URLs that are on some step's
`lesson.images`. It fetches with `launcher::fetch_image`, caches in memory, and
returns a data URL. Each picture shows its source host under it.

### Prompt additions (in `learning::PROMPT`)

For a step not yet passed, go lesson → quiz → scenario, unless the user wants
to skip.
- **Lesson:** `start_lesson`, then teach from the page in 3 to 6 short spoken
  points with `show_lesson`. Pick up to 2 helpful pictures from the
  candidates. Say plainly when the page couldn't be read.
- **Quiz:** `show_quiz` with questions drawn from the page, then read one
  question at a time.
- **Answers:** when the user says an answer, call `answer_quiz`. An injected
  "I picked … in the window" is already recorded, so just react.
- **Explain question:** ask it last, then `grade_explanation` honestly.

### Window layout (below the roadmap, for the focused step)

```
── Lesson · step 2: DHCP and DNS ── Based on: Microsoft Learn ↗
• A DHCP server leases each device an IP address…
• …
[picture]  learn.microsoft.com
── Quiz · 2/4 answered ─────────────
1. What hands out IP addresses?   (A) DNS  (B) DHCP ✓  (C) …  (D) …
2. …                              [A] [B] [C] [D]
Explain in your own words: why can a PC show Wi-Fi but no internet?
[ textarea ................................ ] [Send]
```

Step rows gain small badges: "Lesson ✓", "Quiz 3/4".

### Tests

- **Rust:** answers by letter and by number; a second answer to the same
  question is refused; quiz validation (3 to 5 questions, 4 options, key A to
  D); `show_lesson` refuses an image that isn't a candidate and needs a started
  lesson; reading v1 JSON without the new fields; `learning_image` only allows
  lesson image URLs (a pure `lesson_image_allowed(&Learning, url)` check);
  the injected message text for right and wrong answers; the tool list and
  the tool-count test update.
- **Frontend:** the lesson panel shows its points and "Based on", or the
  fallback note; quiz options are clickable until answered, then show right
  or wrong; the answer key isn't shown for unanswered questions; the explain
  box and its no-call note.

### Needs a live voice test

Flow follows lesson → quiz → scenario; teaches from the page; reads options
clearly; a spoken "B" records; a click is reacted to without double-recording;
own-words grading feels fair.

## Calls made after the builder check

- **Skipping the lesson still reads the page.** `show_quiz` refuses a step
  with no started lesson. To skip to the quiz, Flow calls `start_lesson`
  (which reads the page) and doesn't call `show_lesson`. `Quiz` gets its own
  `from_source` copied from the lesson, and the window shows the same fallback
  note on a quiz that wasn't built from the page.
- **Answers land on the right quiz.** Window commands name the quiz
  explicitly: `learning_answer { topic, step, question, choice }` and
  `learning_explain { topic, step, answer }`. Voice tools (`answer_quiz`,
  `grade_explanation`) use the most recently created quiz across all topics,
  the same way grades find their scenario since fddd87b. So switching topics
  in the window can't misfile an answer.
- **Typed explanations aren't lost.** A typed answer is stored at once, and
  the user's exact text is kept. `grade_explanation`'s `answer` is optional,
  and a typed answer always wins over Flow's paraphrase. `describe` lists "own
  words answer typed, waiting for a grade" so Flow grades it in the next call.
- **The answer key never reaches the window early.** `Question.answer` is
  `Option<usize>` on the wire. `learning_read` sends `null` for every question
  not yet answered (the file on disk keeps the key).
- **Lessons and quizzes survive a roadmap re-save** on steps whose title is
  unchanged, the same as attempts.

## Left to the builder

Styling (match v1), how many characters of page text work best (6,000 to
start), the wording of injected messages and tool replies.
