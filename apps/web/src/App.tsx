import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { RoomEntrance } from './RoomEntrance';
import { X } from 'lucide-react';
import { HomePage } from './HomePage';
import { RoomPage } from './RoomPage';
import { SoloPracticePage } from './SoloPracticePage';
import { TwentyFourPracticePage } from './TwentyFourPracticePage';
import { SokobanPracticePage } from './SokobanPracticePage';
import { LightsOutPracticePage } from './LightsOutPracticePage';
import { PokerPracticePage } from './PokerPracticePage';
import { rememberNickname } from './client-preferences';
import { useGameHallClient } from './gamehall-client';
import type { LobbyGameId } from './lobby-games';
import { isRoomPracticeGame, leavePracticeAddress, practiceBinding, pushPracticeAddress, readPracticeAddress, replacePracticeAddress,
  type PracticeAddress, type PracticeControls, type PracticeGameId, type RoomPracticeBinding } from './solo-navigation';
import { LocalPracticeWaiting } from './LocalPracticeWaiting';

import { useMobileGameViewport } from './useMobileGameViewport';
import { useMediaQuery } from './useMediaQuery';

export function App() {
  const touchDevice = useMediaQuery('(any-pointer: coarse)');
  useMobileGameViewport(touchDevice);
  const client = useGameHallClient();
  const [homeGame, setHomeGame] = useState<LobbyGameId>('gomoku');
  const [practiceRoute, setPracticeRoute] = useState(() => ({ ...readPracticeAddress(), source: 'initial' as 'initial' | 'push' | 'pop' | 'replace', revision: 0 }));
  const practiceGame = practiceRoute.gameId;
  const binding = practiceRoute.room;
  const matchedRoom = binding && client.room?.roomId === binding.roomId && client.room.gameId === practiceGame ? client.room : null;
  const [deferredRoomId, setDeferredRoomId] = useState<string>();
  const visibleRoom = client.room?.roomId !== deferredRoomId ? client.room : null;
  const view = practiceGame ? `${practiceRoute.waiting ? 'local-waiting' : 'practice'}:${practiceGame}` : visibleRoom ? `room:${visibleRoom.roomId}` : 'home';
  const [practiceStatus, setPracticeStatus] = useState<{ pending: 'return' | 'reenter' } | { error: string } | null>(null);
  const [dismissedFriends, setDismissedFriends] = useState<string>();
  const preparePracticeExit = useRef<(() => void) | null>(null);
  const practiceCommand = useRef<symbol | null>(null);
  const finishingBack = useRef(false);
  const triedReentry = useRef<number | undefined>(undefined);
  const previousView = useRef(view);
  const previousRouteRevision = useRef(practiceRoute.revision);
  const homePracticeEntry = useRef<{ gameId: PracticeGameId; origin: string | undefined; top: number } | null>(null);
  const homeFriendEntry = useRef<{ origin: string; top: number } | null>(null);

  useEffect(() => {
    // Native dialogs can focus their first control during a tap, before the click finishes.
    const root = document.documentElement;
    const pointer = () => root.setAttribute('data-pointer-input', '');
    const keyboard = (event: KeyboardEvent) => {
      if (!event.isComposing && !event.metaKey && !event.ctrlKey && !event.altKey &&
          (event.key.startsWith('Arrow') || ['Tab', 'Enter', ' ', 'Escape', 'Home', 'End'].includes(event.key))) {
        root.removeAttribute('data-pointer-input');
      }
    };
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('keydown', keyboard, true);
    return () => {
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('keydown', keyboard, true);
      root.removeAttribute('data-pointer-input');
    };
  }, []);

  const onPracticePop = useEffectEvent(() => {
    const address = readPracticeAddress();
    if (!finishingBack.current && practiceGame && binding && address.room?.roomId !== binding.roomId) {
      // Back has already changed the address. Keep the binding durable while the server confirms leaving practice.
      pushPracticeAddress(practiceGame, binding);
      void exitBoundPractice(binding);
      return;
    }
    if (!finishingBack.current && practiceGame && !binding && (address.gameId !== practiceGame || address.waiting)) {
      preparePracticeExit.current?.();
    }
    finishingBack.current = false;
    if (practiceGame && !binding && !address.gameId) setDeferredRoomId(client.room?.roomId);
    updatePracticeRoute(address, 'pop');
  });
  useEffect(() => {
    const onPopState = () => onPracticePop();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const room = client.room;
    if (!room) return;
    const me = room.members.find((member) => member.seat === room.mySeat);
    if (me) rememberNickname(me.nickname);
  }, [client.room]);

  useLayoutEffect(() => {
    const routeChanged = previousRouteRevision.current !== practiceRoute.revision;
    previousRouteRevision.current = practiceRoute.revision;
    if (previousView.current === view) return;
    const fromView = previousView.current;
    previousView.current = view;
    const popped = routeChanged && practiceRoute.source === 'pop';
    if (view === 'home') {
      const gameId = fromView.startsWith('practice:') || fromView.startsWith('local-waiting:') ? fromView.split(':')[1] : null;
      const practice = gameId === homePracticeEntry.current?.gameId ? homePracticeEntry.current : null;
      const friend = fromView.startsWith('room:') ? homeFriendEntry.current : null;
      const findEntry = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
        .find((element) => !element.matches(':disabled') && !element.closest('[hidden]'));
      const exactEntry = practice?.origin ? findEntry(`button[data-practice-origin="${practice.origin}"]`)
        : friend ? findEntry(`button[data-friend-origin="${friend.origin}"]`) : null;
      const fallbackEntry = gameId && practice ? findEntry(`button[data-practice-game="${gameId}"]`) : null;
      const focusTarget = exactEntry ?? fallbackEntry ?? document.querySelector<HTMLElement>('main h1');
      const savedTop = exactEntry ? (practice ?? friend)?.top : undefined;
      if (savedTop !== undefined && window.scrollY !== savedTop) window.scrollTo({ top: savedTop, behavior: 'instant' });
      else if (!popped && savedTop === undefined && !fallbackEntry) window.scrollTo({ top: 0, behavior: 'instant' });
      focusTarget?.focus({ preventScroll: true });
      const rect = focusTarget?.getBoundingClientRect();
      if (savedTop === undefined || !rect?.height || rect.top < 0 || rect.bottom > window.innerHeight) {
        focusTarget?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      }
    } else {
      if (!popped) window.scrollTo({ top: 0, behavior: 'instant' });
      if (view.startsWith('practice:') || view.startsWith('local-waiting:')) document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    }
  }, [view, practiceRoute]);

  function updatePracticeRoute(address: PracticeAddress, source: 'push' | 'pop' | 'replace') {
    practiceCommand.current = null;
    setPracticeStatus(null);
    setPracticeRoute((current) => ({ ...address, source, revision: current.revision + 1 }));
  }

  function enterPractice(gameId: PracticeGameId, origin?: string, top = window.scrollY) {
    homePracticeEntry.current = { gameId, origin, top };
    homeFriendEntry.current = null;
    pushPracticeAddress(gameId);
    updatePracticeRoute(readPracticeAddress(), 'push');
  }

  function finishPracticeAddress() {
    finishingBack.current = true;
    if (leavePracticeAddress() === 'replace') {
      finishingBack.current = false;
      updatePracticeRoute(readPracticeAddress(), 'replace');
    }
  }

  async function exitBoundPractice(room: RoomPracticeBinding) {
    if (practiceCommand.current) return;
    if (client.connection !== 'online' || matchedRoom?.roomId !== room.roomId) {
      setPracticeStatus({ error: client.connection === 'online' ? '原等待房暂时无法恢复，请重新连接后重试。' : '等待连接恢复后可返回原等待房。' });
      return;
    }
    preparePracticeExit.current?.();
    if (matchedRoom.practiceSeat !== matchedRoom.mySeat) {
      finishPracticeAddress();
      return;
    }
    const request = Symbol();
    practiceCommand.current = request;
    setPracticeStatus({ pending: 'return' });
    const result = await client.setRoomPractice('exit');
    if (practiceCommand.current !== request) return;
    practiceCommand.current = null;
    if (result.ok) finishPracticeAddress();
    else setPracticeStatus({ error: result.error.message });
  }

  const reconcileBoundPractice = useEffectEvent(async () => {
    if (!binding || !matchedRoom || client.connection !== 'online' || practiceCommand.current || finishingBack.current
      || matchedRoom.version < binding.enteredVersion) return;
    if (matchedRoom.practiceSeat === matchedRoom.mySeat) {
      triedReentry.current = practiceRoute.revision;
      return;
    }
    if (practiceRoute.source === 'pop' && triedReentry.current !== practiceRoute.revision && matchedRoom.status === 'waiting') {
      triedReentry.current = practiceRoute.revision;
      const request = Symbol();
      practiceCommand.current = request;
      preparePracticeExit.current?.();
      setPracticeStatus({ pending: 'reenter' });
      const result = await client.setRoomPractice('enter');
      if (practiceCommand.current !== request) return;
      practiceCommand.current = null;
      if (result.ok) setPracticeStatus(null);
      else finishPracticeAddress();
    } else {
      preparePracticeExit.current?.();
      finishPracticeAddress();
    }
  });
  useEffect(() => {
    let current = true;
    queueMicrotask(() => { if (current) void reconcileBoundPractice(); });
    return () => { current = false; };
  }, [binding, client.connection, matchedRoom, practiceRoute.revision, practiceStatus]);

  function exitPractice() {
    if (binding) {
      void exitBoundPractice(binding);
      return;
    }
    preparePracticeExit.current?.();
    if (practiceGame && isRoomPracticeGame(practiceGame)) {
      if (practiceRoute.fromLocalWaiting) finishPracticeAddress();
      else updatePracticeRoute(replacePracticeAddress(practiceGame, true), 'replace');
    } else {
      setDeferredRoomId(client.room?.roomId);
      finishPracticeAddress();
    }
  }

  function present(content: ReactNode) {
    const poker = (practiceGame ?? visibleRoom?.gameId) === 'texas-holdem';
    const waiting = practiceGame ? practiceRoute.waiting : visibleRoom?.status === 'waiting';
    const scope = practiceGame ? binding?.roomId ?? 'local' : visibleRoom?.roomId;
    return <RoomEntrance key={scope} poker={poker} waiting={Boolean(waiting)} practice={Boolean(practiceGame)}>{content}</RoomEntrance>;
  }

  if (practiceGame && practiceRoute.waiting && isRoomPracticeGame(practiceGame)) {
    return present(<LocalPracticeWaiting gameId={practiceGame} onStart={() => {
      pushPracticeAddress(practiceGame, undefined, true);
      updatePracticeRoute(readPracticeAddress(), 'push');
    }} onLeave={() => {
      setHomeGame(practiceGame);
      setDeferredRoomId(client.room?.roomId);
      updatePracticeRoute(replacePracticeAddress(null), 'replace');
    }} />);
  }
  if (practiceGame === 'sokoban') return <SokobanPracticePage onExit={exitPractice} />;
  if (practiceGame === 'lights-out') return <LightsOutPracticePage onExit={exitPractice} />;
  if (practiceGame) {
    const returning = practiceStatus !== null && 'pending' in practiceStatus;
    const props: PracticeControls = { onExit: exitPractice, inviteCode: binding?.code, prepareExitRef: preparePracticeExit, returning,
      resumeUnfinishedOnly: practiceRoute.source === 'push' && Boolean(binding || practiceRoute.fromLocalWaiting) };
    const error = practiceStatus && 'error' in practiceStatus ? practiceStatus.error : null;
    const reconnecting = Boolean(error && (client.connection === 'connecting'
      || (client.connection === 'online' && !matchedRoom && client.session?.reconnectableRoomCode === binding?.code)));
    const friendsSignature = matchedRoom && matchedRoom.members.length > 1
      ? `${matchedRoom.roomId}:${matchedRoom.members.filter(({ seat }) => seat !== matchedRoom.mySeat).map(({ seat, nickname }) => `${seat}:${nickname}`).join(',')}` : null;
    const friendsWaiting = friendsSignature !== null && dismissedFriends !== friendsSignature;
    return present(<>
      {practiceGame === 'twenty-four' ? <TwentyFourPracticePage {...props} />
        : practiceGame === 'texas-holdem' ? <PokerPracticePage {...props} initialConfig={binding?.pokerConfig} />
        : <SoloPracticePage key={practiceGame} {...props} gameId={practiceGame} initialDifficulty={binding?.boardLevel}
          session={client.session} sessionLoading={client.loading} refreshSession={() => client.reconnect('session')} />}
      {binding && (returning || error || friendsWaiting) && <aside className="practice-room-notice" role={error ? 'alert' : 'status'}>
        <span>{returning ? practiceStatus.pending === 'return' ? '正在返回等待房…' : '正在恢复本机练习…'
          : error ?? '好友已加入等待房'}</span>
        {!returning && <button type="button" className="ui-button" disabled={reconnecting} onClick={client.connection === 'offline' && error ? () => client.reconnect() : exitPractice}>
          {reconnecting ? '正在重新连接…' : client.connection === 'offline' && error ? '重新连接' : error ? '重试返回' : '回房间'}
        </button>}
        {!returning && !error && friendsSignature && <button type="button" className="ui-button is-quiet" aria-label="关闭好友入座提示"
          onClick={() => setDismissedFriends(friendsSignature)}><X size={16} aria-hidden="true" /></button>}
        {error && client.error?.event === 'room:closed' && isRoomPracticeGame(practiceGame) && <button type="button" className="ui-button" onClick={() => {
          preparePracticeExit.current?.();
          updatePracticeRoute(replacePracticeAddress(practiceGame, true), 'replace');
        }}>回本机等待房</button>}
      </aside>}
    </>);
  }
  return visibleRoom ? present(<RoomPage client={client} onPractice={(gameId) => {
    setHomeGame(gameId);
    pushPracticeAddress(gameId, practiceBinding(visibleRoom));
    updatePracticeRoute(readPracticeAddress(), 'push');
  }} />)
    : <><HomePage client={client} initialGame={homeGame} onSelectGame={setHomeGame}
      onPractice={enterPractice} onFriendEntry={(origin) => { homeFriendEntry.current = { origin, top: window.scrollY }; }} />
      {client.room && <aside className="practice-room-notice"><button className="ui-button" type="button"
        onClick={() => setDeferredRoomId(undefined)}>返回好友房</button></aside>}
    </>;
}
