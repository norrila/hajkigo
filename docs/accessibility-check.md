# Screen-reader check with NVDA

A person runs this; a script cannot hear what NVDA says. About 45 minutes. It covers what
`docs/feature-parity.md` gap 8 lists as not done: a screen-reader run, the admin by keyboard, the sketch by keyboard.

## Setup

1. NVDA, free, from NV Access: https://www.nvaccess.org/download/ (a tool used for testing, not shipped with
   hajkigo). Install or run the portable copy; Swedish voice if you have it, so the Swedish texts are read naturally.
2. hajkigo running (`npm start`), opened in Edge or Chrome at `http://127.0.0.1:8080/?map=demo`.
3. Keys used below: **Tab** / **Shift+Tab** move between controls; **NVDA+F7** lists landmarks, headings, links and
   buttons (NVDA key = Insert, or Caps Lock if you chose that); **NVDA+Space** switches between browse and focus mode.
   Use the mouse for nothing.

## What to do, and what should be heard

For each step write down **OK**, or what NVDA said instead (silence, an English word, "button" with no name, a
wrong state). A phone voice memo is fine.

| # | Do | Expected |
|---|---|---|
| 1 | Load the page | The page title "Demokommun". NVDA+F7 → Landmarks: banner, search, main, the layer panel "Lager", contentinfo |
| 2 | Tab through the toolbar | Every button says what it does ("Lager", "Information", "Mät sträcka", … "Zooma in"), and pressed or not |
| 3 | Open "Lager", Tab through it | Each layer: its name, "checkbox, checked/not checked"; each slider: "Opacitet för <layer>", its value; Space toggles a layer |
| 4 | Search: type "skola", arrow down, Enter | The number or names of the hits are read as you arrow; Enter moves the map and is announced or shown in the side panel |
| 5 | Tab to the map | Its name tells you the keys (arrows pan, + and − zoom, Enter for information) |
| 6 | Arrows, then + and −, then Enter | Panning and zooming happen (NVDA may say nothing; that is fine). Enter opens information about what is at the centre, and it is read |
| 7 | Escape | The side panel closes and focus goes back to where you were |
| 8 | Open "Skriv ut karta", Tab through the form | Each field has its label (Rubrik, Papper, Orientering, Skala, Upplösning, Teckenförklaring) |
| 9 | Open "Rita", Tab and arrow through it | The groups are read by name (Rita, Ändra, Färg, Fil); each colour has a name, not only a look |
| 10 | Save the sketch as GeoJSON with nothing drawn | The message "Skissen är tom" is read without moving focus |
| 11 | Open `http://127.0.0.1:8080/admin`, Tab through the list and one layer form | Every field has a label; Save and Cancel are named; an error on save is read |

## Report back

The table with OK or what was heard, plus anything confusing even if it "worked". I turn every non-OK row into a fix
and a test where one can be written.

Not covered here: a Swedish law review of the accessibility statement's wording, and mobile screen readers (TalkBack,
VoiceOver).
