# penfight

Open `index.html` to play solo or share one screen with a friend. Standard matches are first to five round wins.

Choose **Time Limit** to play against the computer or a second player on the same screen. Set a duration from 1 to 15 minutes. The player with the most round wins takes the match. A shot released before time runs out can finish.

## Online multiplayer

1. With Node.js 22 or newer installed, open a terminal in this folder and run `node server.js`.
2. Open the game in a browser. Use `http://localhost:3000` for two tabs on the same device. For two devices on the same network, use `http://<server-computer-LAN-IP>:3000` on both devices.
3. Choose **Online**, click **Create room**, then send the invite link to the second player. They open it and click **Join**. You can also share the eight-character room code.

For play across different networks, run `node server.js` on a Node.js host reachable by both players and use its HTTPS address when creating and sharing the invite. The host can supply a `PORT` environment variable. Run one server instance so both players reach the same room.

The standalone Node server keeps rooms in memory and closes them when it restarts. A room also closes when either player clicks **Leave room** or after two hours without activity.

### Deploy online multiplayer on Vercel

1. In your existing game project, open **Storage**, create or select **Upstash for Redis**, and connect it to the **Production** environment. The API accepts the generated `KV_REST_API_URL` and `KV_REST_API_TOKEN` variables, or `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
2. Deploy this revision from the repository root. Use the **Other** framework preset and clear any custom Build Command or Output Directory overrides so Vercel uses the commands in `vercel.json`.
3. On the new deployment, choose **Online → Create room** and open its invite in a separate browser or private window.

Vercel serves the game assets and room API at the same address. Redis shares room state across function instances and expires inactive rooms after two hours. The Redis credentials belong in server-side project environment variables.
