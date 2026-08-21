# CFG QUEST — Custom CFG Classroom Edition

A classroom Context-Free Grammar game built with HTML, CSS, JavaScript, and PeerJS/WebRTC.

## Revised classroom flow

The instructor now defines the CFG used by the room:

- **N — Non-Terminals**
- **T — Terminals**
- **S — Starting Symbol**
- **P — Production Rules**

Example:

- Non-Terminals: `S`
- Terminals: `a,b`
- Start Symbol: `S`
- Production: `S → aSb | ab`

The game is no longer limited to that example grammar. It validates the instructor's CFG, creates challenge strings from it, checks membership with a general CFG parser, and can render a parse tree for valid strings.

### Round timing

1. Instructor clicks **START GAME**.
2. A synchronized **instructor-configurable ready countdown** begins.
3. The question appears only after the countdown.
4. Students have the **instructor-selected question time** to answer VALID or INVALID.
5. A submitted answer is locked and does **not** reveal correctness early.
6. When all round participants answer, or the instructor-selected answer timer expires, the game reveals the correct answer and the updated leaderboard.
7. The game stays in review mode with **no automatic next question**.
8. The instructor clicks **NEXT QUESTION** to begin another instructor-selected countdown.
9. After the final question, the instructor button ends the game and shows final results.

### Scoring

- Correct answer: **the instructor-selected point value in classroom mode** (5 points by default in Solo Practice)
- Incorrect answer: **0 points**
- Timeout: **0 points**
- There is no speed bonus.

### Parse tree

- Parse-tree viewing has **no timer**.
- The student can exit using **EXIT PARSE TREE** or the close button.
- The next classroom round is controlled by the instructor.

## Production-rule input

Use one production per line or separate rules with semicolons.

Examples:

```text
S → aSb | ab
```

```text
S -> E
E -> E + T | T
T -> id
```

For multi-character symbols such as `id`, use spaces between symbols in production rules where needed.

Epsilon is supported using `ε`, `epsilon`, `eps`, `lambda`, or `λ`.

## Multiplayer notes

- The room is peer-to-peer through PeerJS/WebRTC.
- Maximum: **40 players**.
- Instructor chooses **1–20 questions**.
- Keep `host.html` open for the whole classroom session.
- For multiple devices, deploy the folder to GitHub Pages or another HTTPS host. A `file:///` link cannot be opened by students on other devices.
- No Firebase configuration is required.

## Files

- `index.html` — student join/home page
- `game.html` — student game and solo mode
- `host.html` — instructor CFG setup and live dashboard
- `styles.css` — interface styles
- `script.js` — student/solo logic, timers, answer locking, parse-tree display
- `host.js` — instructor room state, round control, scoring, leaderboard
- `shared.js` — CFG parser, question generation, room helpers, explanations
- `robot.png` — game mascot

## Deploy to GitHub Pages

1. Upload the folder contents to a GitHub repository.
2. Open **Settings → Pages**.
3. Choose **Deploy from a branch**.
4. Select the `main` branch and `/(root)`.
5. Save and open the generated HTTPS site.
6. Instructor opens `host.html`, creates a room, and shares the code/link.


## Solo practice item selection

- Practice Solo now asks for the player name and number of questions before starting.
- Solo players can choose **1–20 questions**.
- The selected count is used for the level indicator, progress chips, final result, and scoring.
- Solo scores remain visible in the in-game leaderboard alongside previous solo practice results saved on the same device.
- Completed solo runs are saved to the home Solo Leaderboard.

## Responsive layout

The home page, game interface, parse-tree view, leaderboards, countdown overlay, and instructor dashboard include responsive layouts for desktop, laptop, tablet, and phone screen sizes. On small screens, game navigation becomes a bottom navigation bar so important views remain accessible.


## Instructor-configurable room settings
- Number of challenges: 1–20
- Ready countdown: 1–60 seconds
- Question timer: 5–120 seconds
- Points per correct answer: 1–100

These settings are stored with the room and sent to every connected student so the host and student timers/scoring stay synchronized.

## Player join behavior
- When a student enters the correct 6-character room code and connects successfully, the instructor roster updates immediately.
- The student appears in **PLAYERS** before Question 1 begins.
- Join information is sent both as PeerJS connection metadata and as a normal join message for reliability.
- Reconnecting with the same player ID restores that player instead of creating a duplicate roster entry.


## Instructor Play Mode
- Enable **Instructor Plays Too** before creating the room.
- The instructor answers the same VALID/INVALID question during the same instructor-set answer timer.
- Instructor points use the same points-per-correct setting and appear in the live leaderboard.
- Every connected student is included when a question goes live; a delayed READY message will not exclude them.


## Room capacity

The instructor can choose the maximum number of student players for each room from **1 to 40**. If **Instructor Plays Too** is enabled, the instructor participates without consuming a student slot.

### Classroom connection reliability
- Students automatically reconnect to the same room after a brief network/PeerJS interruption.
- The instructor broadcasts the current room state every second, so countdown, active question, reveal, and leaderboard states resynchronize automatically.
- A temporary signaling interruption no longer immediately shows a false “room not found” message after a student has joined.
- Keep the instructor tab open for the duration of the classroom game.

### Classroom answer flow
- The before-question countdown and the answer timer are two separate phases.
- When the ready countdown reaches zero, the question becomes answerable and the instructor-selected answer timer starts.
- Submitting early locks only that participant's answer and opens the live leaderboard preview.
- The round does **not** reveal early just because everyone has already answered; the answer timer runs until zero.
- Correct answers and current-round points are revealed/applied when the answer timer reaches zero.

## Classroom timer flow (v12)
- The READY countdown and ANSWER timer are separate phases.
- READY reaching zero only makes the question live; it never submits a timeout.
- The instructor/host is authoritative for the end of the ANSWER timer, preventing participant-device clock drift from instantly timing a player out.
- While ACTIVE, unanswered participants can choose VALID/INVALID and submit.
- After an early submission, that participant immediately sees the live leaderboard preview while the round continues.
- Correct answer and current-question points are revealed only after the host ends the answer phase.


## Real-time classroom scoring

- As soon as the instructor receives a participant answer, the configured points are calculated immediately.
- The instructor dashboard and every connected participant receive the updated leaderboard right away.
- The answer timer continues for participants who have not answered yet.
- Final round reveal does not award the same points again.
