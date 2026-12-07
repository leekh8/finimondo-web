import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { ACTION, EVENT } from '../../shared/protocol.js';

// 실제 서버를 띄운다. handler 만 부르는 검사로는 /api/room 이 없는 것을 못 잡았다
// (2026-07-22 부터 화면은 이 주소를 쓰는데 Node 서버에는 없어서 방이 안 만들어졌다)
const PORT = 38471;
let child;

beforeAll(async () => {
  child = spawn(process.execPath, [fileURLToPath(new URL('./index.js', import.meta.url))], { env: { ...process.env, PORT } });
  await new Promise((ok, no) => { child.stdout.once('data', ok); child.once('exit', no); });
});
afterAll(() => child.kill());

const issue = async () => (await (await fetch(`http://127.0.0.1:${PORT}/api/room`, { method: 'POST' })).json()).roomId;

function talk(room, action, payload) {
  return new Promise((ok, no) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?room=${room}`);
    ws.on('error', no);
    ws.on('open', () => ws.send(JSON.stringify({ action, payload })));
    ws.once('message', raw => ok({ ws, ...JSON.parse(raw) }));
  });
}

describe('방 만들기 (화면과 같은 순서)', () => {
  it('받은 코드로 방이 생기고, 그 코드로 친구가 들어온다', async () => {
    const code = await issue();
    expect(code).toMatch(/^[0-9A-F]{6}$/);
    const host = await talk(code, ACTION.CREATE_ROOM, { playerName: '가', maxPlayers: 4 });
    expect(host.event).toBe(EVENT.ROOM_CREATED);
    expect(host.data.roomId).toBe(code);
    const guest = await talk(code, ACTION.JOIN_ROOM, { playerName: '나', roomId: code });
    expect(guest.event).toBe(EVENT.ROOM_JOINED);
    expect(guest.data.players).toHaveLength(2);

    // 이미 있는 방을 덮어쓰지 못한다
    const other = await talk(code, ACTION.CREATE_ROOM, { playerName: '다' });
    expect(other.event).toBe(EVENT.ERROR);
    for (const c of [host, guest, other]) c.ws.close();
  });
});
