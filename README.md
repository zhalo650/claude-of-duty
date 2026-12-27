# Claude of Duty

A first-person shooter that runs in the browser. Wall run, slide and grapple around a junkyard and fight waves of haywire
robots with five guns, or duel one other player in a 1v1 arena. Nothing to install and no account: this folder is the whole
site, with no build step.

## Play alone

Open the page and pick a difficulty.

## Duel another player (1v1)

1. Open the page and press **PLAY 1v1**. The page makes a room and shows a link: its own address, which now ends in
   `#r=` and a code.
2. Send that link to the other player (the Copy button puts it on the clipboard). They open it and press **PLAY 1v1**.
3. The match starts. First to 7 kills wins (5 or 10 can be picked on the page instead).

The two browsers talk to each other directly, so no game server sits between the players. A room is for two: a third
visitor is told that the room is full. A page that is reloaded finds its room again by itself, and so does the other one.
If the page says it cannot reach the matching service, it keeps trying; Retry asks again at once.

## Putting it online

Any static web host will do. For GitHub Pages: put the contents of this folder in a repository and switch Pages on.
The empty `.nojekyll` file tells Pages to serve the files as they are.

## What the page fetches from elsewhere, and when

When the page opens:
- the 3D library three.js r128, from cdnjs.cloudflare.com
- two typefaces (Barlow Semi Condensed, Bungee), from Google Fonts (fonts.googleapis.com, fonts.gstatic.com)

Nothing else, for as long as you play alone: no other connection is opened and the 1v1 library is not even loaded.

Only when you press PLAY 1v1, or when you open a link that somebody sent you (an address ending in `#r=` and a code):
- the page registers its room with the public PeerJS matching server (0.peerjs.com), which brings the two browsers
  together, and stays connected to it while the page is open.

Only when the second player arrives:
- a Google STUN server (stun.l.google.com) and the PeerJS TURN servers (eu-0.turn.peerjs.com, us-0.turn.peerjs.com)
  help the two browsers find a way to each other. After that the game data goes straight from one browser to the
  other. As in any direct call, each player's device then sees the network address of the other's.

The game has no analytics, no trackers and no advertisements, and it sets no cookies. Settings and best scores stay in
the browser's own storage.

## Credits and licences

- three.js r128: MIT licence, loaded from cdnjs.
- PeerJS 1.5.5: MIT licence, included as `js/vendor/peerjs.min.js`; its licence text is `js/vendor/PEERJS-LICENSE.txt`.
- Sound recordings: public domain (CC0 1.0), each one listed with its source in `assets/sfx/CREDITS.md`.
