import { createRoomHandler, roomJSON } from '../room-service.js';
import { createRedisStore } from '../room-store.js';

let handleRoom;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const action = url.searchParams.get('action');
    const pathname = url.pathname === '/api/rooms' && (code !== null || action !== null)
      ? '/api/rooms/' + code + '/' + action
      : url.pathname;
    const redisURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
    const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
    if (!redisURL || !redisToken) {
      return roomJSON(503, { error: 'Online rooms are unavailable. Connect Upstash Redis to this Vercel project and redeploy.' });
    }
    handleRoom ??= createRoomHandler(createRedisStore(redisURL, redisToken, process.env.VERCEL_ENV));
    return handleRoom(request, pathname);
  },
};
