# Sh!tTalk

Chat, voice, video and screen sharing for you and your friends, on your own server. It runs in the browser and can be installed like an app on phones and computers. People join with an invite link, which offers them the Windows or Android app, or the web app. The owner can make others admins, so they can invite people too.

- Text channels, private messages and private groups, with files, reactions, replies and every emoji
- Threads, pinned messages, polls, and events that remind whoever is coming
- Voice messages, bold, quotes, code and spoilers, link previews, and emoji and stickers of your own
- Private channels, and members who may do only some of what admins do
- A status, do not disturb, quiet hours, and muting for each chat
- Read receipts, which everyone can turn off for themselves
- Messages that disappear after a while, and a download of everything you wrote
- Blocking, reporting, and a list of what admins did
- Messages you write now and send later, and one page with every picture and file of a chat
- A colour and a background for each chat, just for you or for everyone, and icons for channels, groups and servers. The chat says who changed what
- Up to four chats open beside each other on a computer
- Switches to be notified on your phone or PC even while you have it open
- Webhooks, so that other programs can post. See [Webhooks](#webhooks)
- A mixing deck: two decks, a crossfader, EQ and beat matching, with your own music
- Record the call, crop it, and post it or put it on the soundboard. Everyone sees when somebody records
- A soundboard, with hundreds of thousands of online sounds if you add a free key from Freesound (Settings, This place)
- A synth to play together in a call, on screen, with computer keys or a MIDI keyboard, and to record into loops.
  Every MIDI channel can have its own instrument
- A chat beside every call, and a search through everything ever said
- GIFs and stickers, with a free key from KLIPY (Settings, This place)
- Voice and video calls, meant for up to about 10 people
- Screen sharing up to 1440p at 60 fps, on the graphics card where the browser allows it
- A soundboard, with five terrible sounds to start you off
- A looper in every call: record a beat, layer sounds on it together, and download the mix
- Background noise removal, push to talk and a microphone test
- Notifications, which you can answer from on Android
- See which devices everyone is on, and whether each is in use, away or in a call
- A second server that takes over when yours goes down, if you want one
- An optional [Windows app](desktop/README.md) with hotkeys that work inside games
- An optional [Android app](android/README.md) with real notifications, your gallery, and calls that go on with the screen off

It is young software. Keep a backup of your `data` folder.

## What you need

- A Linux server with Docker and Docker Compose. The call server uses Docker's host networking.
- To use it from outside your home: a web address with https, a reverse proxy, and two forwarded ports.

## Install

1. Make a folder and get the two files:

   ```sh
   mkdir shittalk && cd shittalk
   curl -O https://raw.githubusercontent.com/jezzabronz/shittalk/main/docker-compose.yml
   curl -o .env https://raw.githubusercontent.com/jezzabronz/shittalk/main/env.example
   ```

2. Open `.env` and set `SERVER_ADDRESS` to your server's own IP address on your network.

3. Start it, and look for the setup link:

   ```sh
   docker compose up -d
   docker compose logs shittalk
   ```

4. Open the link from the log. It works once and makes you the owner.

Microphones, cameras and screen sharing only work over https. To try calls at home before you have a web address, use `https://<your server>:8111` and accept the browser's certificate warning.

## Use it from anywhere

1. **Reverse proxy.** Point your https address at port `8110`. The proxy must pass on WebSockets and the `X-Forwarded-For` and `X-Forwarded-Proto` headers, and allow big uploads. With nginx:

   ```nginx
   client_max_body_size 0;
   location / {
       proxy_pass http://192.168.1.10:8110;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_read_timeout 1h;
   }
   ```

2. **Router.** Forward `7881` TCP and `7882` UDP to your server. Calls travel through these directly, not through the proxy. Don't forward `7880` or `8111`.

3. **Settings.** In `.env`, set `PUBLIC_URL` to your https address and `INTERNET=1`, then run `docker compose up -d`.

## Settings

| In `.env` | What it does | Default |
|---|---|---|
| `SERVER_ADDRESS` | Your server's IP address on your network. Needed. | |
| `PUBLIC_URL` | The https address people open. Used in invite links. | empty |
| `INTERNET` | `1` once the two ports are forwarded, so calls work from outside | `0` |
| `MAX_UPLOAD_MB` | The biggest file people can send. Big files go in pieces, so Cloudflare's 100 MB limit doesn't matter | `500` |
| `MASTER_URL`, `MASTER_KEY` | Make this a slave of another server. See [A second server](#a-second-server) | empty |
| `PORT` | Where your reverse proxy finds it | `8110` |
| `TRIAL_PORT` | https for trying it at home | `8111` |

## Ports

| Port | For | Forward on the router? |
|---|---|---|
| 8110 TCP | The app, behind your reverse proxy | No |
| 8111 TCP | Trying it at home | No |
| 7880 TCP | The app talking to the call server | No |
| 7881 TCP | Calls, when UDP is blocked | Yes |
| 7882 UDP | Calls | Yes |

## A second server

A slave is another Sh!tTalk somewhere else, with its own address and internet connection. It keeps a full copy, and takes over when the master is gone. You can have several, in an order you choose.

1. On the master, set `PUBLIC_URL`. Then open Settings, Servers, give the slave a name and choose **Make a key**.
2. On the other machine, install Sh!tTalk as above with an empty `data` folder, its own `SERVER_ADDRESS`, `PUBLIC_URL`, https and forwarded ports. Before you start it, put the master's address and the key in `MASTER_URL` and `MASTER_KEY` in its `.env`.
3. Wait until the list of servers shows it as Ready.

What happens then:

- After 20 seconds without the master, the first slave that has a full copy takes over. Everyone's app moves there by itself, stays signed in, and rejoins the call. People can post as usual.
- When the master is back, it collects what it missed. Two minutes later everyone moves back, but never out of a call.
- If both were in use at the same time, because only the line between them was down, messages from both are kept. Where a setting was changed on both, the master's wins.
- Before updating or restarting the master, use **Hand over** in Settings, Servers. Everyone stays on the slave until you move them back.

Good to know:

- **A slave holds everything**: messages, private chats, files and accounts, and could sign in as anyone. Only use a machine whose owner you trust. Removing a slave stops its updates, but its copy stays until you delete it there.
- Settings, Servers shows the version each server runs, and the owner can rename them there, the master too.
- Run the same version on all of them. With different versions, a slave keeps its copy but gets nothing new.
- If the master dies suddenly, the last second or so may only turn up once it is back.
- Someone who has never opened Sh!tTalk in that browser can't be sent on by a server that is down. Give them the slave's address.
- The first time at a new address, browsers ask for the microphone again.
- It is not a backup. Whatever is deleted is deleted everywhere.

## Webhooks

Other programs can post into a channel. Open the channel, choose the three dots at the top, then **Webhooks**, and make one. You get an address, which is shown only once. Anyone who has it can post there, so keep it to yourself.

```sh
curl -d '{"text": "The washing is done"}' https://chat.example.com/api/hooks/<id>/<key>
```

In Home Assistant, put this in `configuration.yaml`, then use the action `rest_command.shittalk` in an automation:

```yaml
rest_command:
  shittalk:
    url: "https://chat.example.com/api/hooks/<id>/<key>"
    method: post
    content_type: "application/json"
    payload: '{"text": {{ message | tojson }}}'
```

A webhook can post up to 30 messages a minute.

## Internet speed

Everything goes through your server. It uploads each screen share once for every viewer outside your home.

| Screen share setting | Up to |
|---|---|
| Sharp (1080p, 30 fps) | 5 Mbps |
| Smooth (1080p, 60 fps) | 18 Mbps |
| Smooth and sharper (1440p, 60 fps) | 30 Mbps |

A still screen uses almost nothing.

## Update

```sh
docker compose pull && docker compose up -d
```

If a call setting changed, also run `docker compose restart calls`. That ends any call in progress.

## Back up

Everything is in the `data` folder: accounts, messages, files and keys. Stop the app, copy the folder, and start it again. Keep the copy private.

## Privacy

Messages and files are stored on your server and are not end-to-end encrypted, so whoever runs the server could read them. Calls are encrypted on the way to and from the server. Notifications go through the browser maker's push service, or Google's for the Android app. They are encrypted on the way, so that service can't read them. If you turn GIFs on, people's browsers load them straight from KLIPY, which sees their address and what they search for there. To show a preview under a link, your server opens the linked page, so that site sees your server's address. It never opens addresses on your own network, and you can turn previews off in Settings, This place. Somebody who reports a message shows a copy of it to the admins, also from a private chat. Online sounds also load straight from Freesound, which sees people's addresses, while your server does the searching. The server asks GitHub for the newest Windows and Android apps when someone opens that page in Settings.

## Build it yourself

```sh
docker build --build-arg VERSION=dev -t shittalk:local .
npm ci && npm test      # needs Node 24
```

## Licence

MIT. Other people's work in here is listed in [THIRD_PARTY.md](THIRD_PARTY.md).
