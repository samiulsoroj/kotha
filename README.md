# Kotha — voice-only random stranger chat

Random ekjon stranger-er sathe match hoy, ar kotha hoy **shudhu voice note diye**. Kono text box nei.

- Kono signup nei. Browser nijer jonno ekta random ID localStorage-e rakhe (block/ban-er jonno).
- Voice note server-er memory diye shoja onno jon-er kache jay, **disk-e kothao save hoy na**.
- Kono npm package lage na. Shudhu Node.js.

## Files

```
kotha/
  server.js         <- matching, voice relay, report/ban (sob setting file-er upore)
  public/index.html <- puro website (design + code ek file-e)
  package.json
```

## Nijer computer-e chalano

1. Node.js 18 ba er beshi install koro (nodejs.org).
2. Ei folder-e terminal khule:
   ```
   node server.js
   ```
3. Browser-e `http://localhost:3000` kholo.
4. Test korte duita window lagbe: ekta normal, ekta Incognito. Duitatei "Start talking" chaplei match hobe.

## Phone-e test / internet-e chalano

Browser shudhu **HTTPS** site-e (ba localhost-e) mic use korte dey. Tai phone-e test korte hole site-ta online dite hobe.

**Shobcheye shohoj:** ei repo-te `render.yaml` ache. Tai Render-e "New → Blueprint" diye repo-ta select korlei shob setting nije nije boshe jabe.

**Hate kore Render.com-e:**
1. Folder-ta GitHub-e upload koro.
2. Render-e New → Web Service → repo select koro.
3. Build command: kichu na (faka). Start command: `node server.js`
4. Environment variable: `TRUST_PROXY` = `1`
5. Deploy korle ekta `https://...onrender.com` link pabe, sheta phone-e kholo.

Railway, Fly.io ba nijer VPS (Nginx + HTTPS) eo cholbe. Free plan-e kichukkhon keu na thakle server ghumiye pore, pore prothombar khulte 30-50 second lagte pare.

**Jeta mone rakhte hobe:** shob state memory-te thake, tai **ekta matro server instance** chalabe (Render-e instance 1 rakho).

## Settings (server.js-er upore)

| Setting | Default | Ki kore |
|---|---|---|
| `MAX_CLIP_SECONDS` | 60 | ekta voice note-er shorboccho length |
| `MAX_CLIP_BYTES` | 1.2 MB | ekta clip-er shorboccho size |
| `MIN_GAP_MS` / `MAX_CLIPS_PER_MIN` | 1.5 s / 15 | spam thekate |
| `REPORTS_TO_BAN` / `BAN_MINUTES` | 3 / 60 | 3 jon alada manush report korle 1 ghonta ban |

Website-er shob lekha `index.html`-er `const T = {...}`-e ek jaygay ache, chaile Bangla-y bodle nite paro. Naam "Kotha" bodlate `index.html`-e "Kotha" khuje replace koro.

## Launch-er age jegulo bhabte hobe

- **iPhone ↔ Android:** app-ta age AAC/MP4 format-e record korar cheshta kore, karon sheta prae sob phone-e chole. Kono browser na parle WebM-e record kore, ja purono iPhone-e na choltei pare. Tokhon bubble-e "Can't play on this browser" dekhabe. Ekdom 100% compatibility chaile server-e ffmpeg diye clip convert korte hobe.
- **Moderation:** text-e kharap shobdo filter kora jay, voice-e jay na. Ekhon shudhu Report → block → ban ache. Ban browser ID diye hoy, IP diye na (BD-te onek mobile user eki IP share kore). Tai keu browser data clear kore abar ashte pare. User barle phone OTP login ba auto-transcription diye flag korar kotha bhabo.
- **Legal:** 18+ check, ekta Privacy Policy ar Terms page, ar Bangladesh-er cyber/data law niye ekbar kotha bole nio.
- **Scale:** ekta server-e onek hajar connection cholbe. Er beshi lagle Redis diye multi-server setup korte hobe.
