# P27 — Penalty kicks and goalkeeper control

## Universal match rule

The goalkeeper-control rule applies to every match mode whenever a penalty kick or penalty shootout is active; it is not restricted to the CUP OF CHAMPION.

- A human goalkeeper controls their own goalkeeper avatar using the goalkeeper's role-specific touch controls.
- The goalkeeper remains the player's career avatar. There is no temporary switch to another footballer.
- A human outfield player remains attached to their own avatar and can take the awarded penalty when selected as the penalty taker.
- If no eligible human goalkeeper is participating, the goalkeeper is system-controlled.
- During a shootout, the current human shooter aims and sets shot power; a human goalkeeper on the defending side chooses the dive. The server calculates goal, miss or save; the client cannot submit the verdict.

## In-match penalty restart

A foul by a defending player inside the penalty area is awarded as a penalty restart. The server places the ball on the penalty mark, prefers the participating human outfield player as taker, and positions the defending goalkeeper on the goal line. The regular shot action resolves the kick through the match simulation, and the goalkeeper uses their normal role-specific controls.

## Competition shootout

A tied CUP OF CHAMPION knockout match proceeds through the configured extra time and then the server-authoritative shootout:

- five initial kicks per side, alternating;
- an uncatchable lead ends the shootout early;
- tied after five each: sudden death, one kick per side until separated;
- score and winner are stored separately from the match's regulation/extra-time score;
- the fixture and career outcome are finalized only after the shootout has a decisive result.

The goalkeeper is eligible to take a kick as one of the team's five players.

## Security and state

The room phase is `penalty-shootout`. The authenticated room token can submit only normalized shot-aim/power or goalkeeper-dive coordinates for the participant currently assigned that role. The server computes the result and preserves the attempt sequence in the room checkpoint.
