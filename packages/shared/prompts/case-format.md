- The **opening** is what everyone knows at the start.
- **Evidence** is found by searching a place or spot. It proves only the
  observation it records.
- A **statement** is what a character says. It is true, or false with a
  reason (`why`). The child is never told which.
- A **tell** is a revealing action such as a glance or a fidget.
- A **conclusion** is a named inference over clues and other conclusions. It
  clears a suspect, names the culprit (in no gate, tell or spot), explains a
  red herring or feeds a gate.
  The game checks conclusions at accusation and keeps them hidden.

A character gives some statements on first meeting, others when asked, with
nothing held (so an asked statement is no step on a route), and others only
through a gate: after their
earlier clues are out, when the child shows them the right clue, or when the
child presses a line of questioning that a tell hints at. A gated statement
can take back an earlier false one.

`confirms` and `contradicts` list other clue IDs. Write each link on one clue only.
Evidence, tells and true statements can confirm one another, as can two lies.
A contradiction needs a false statement. The notebook shows links between held clues.

Every condition (`after`, `use`, `rule`, `revealed_by`, `with`) is an id or
conclusion, a list meaning any, `{"any": [...]}` or `{"all": [...]}`, nested.

State each fact with every name, time, place and object it depends on. Names
of people, places and spots stay as written. `personality` and `wants`
direct the narrator.
