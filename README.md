# Undercover & Mr. White

Party word game for friends, each on their own phone.

**Play:** https://visweswar283.github.io/Undercover/

- The host creates a game and shares the 4-letter code or invite link; friends join with their names.
- Easy / Medium / Hard word levels (500+ pairs, no repeats until a level is used up).
- Any number of Undercovers and Mr. Whites; the host can adjust the mix if fewer people join.
- A caught Mr. White (and optionally a caught Undercover) guesses the civilians' word on their own phone to win.
- **Offline mode** for flights: installs to the Home Screen and works in airplane mode. A 7-letter code lets every phone work out its own word with no network; clues and votes go in a Bluetooth chat app such as Bitchat, and the host's phone keeps score.
- Scores, round history, resume after closing the page, and a saved "last game".

Phones sync through free public MQTT brokers (HiveMQ, EMQX, Mosquitto); there is no server of our own. The host's phone keeps the game.
