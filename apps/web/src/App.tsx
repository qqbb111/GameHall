import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import { leavePracticeAddress, practiceFromSearch, pushPracticeAddress, type PracticeGameId } from './solo-navigation';

import { useMobileGameViewport } from './useMobileGameViewport';
import { useMediaQuery } from './useMediaQuery';

export function App() {
  const touchDevice = useMediaQuery('(any-pointer: coarse)');
  useMobileGameViewport(touchDevice);
  const client = useGameHallClient();
  const [homeGame, setHomeGame] = useState<LobbyGameId>('gomoku');
  const [practiceRoute, setPracticeRoute] = useState(() => ({ gameId: practiceFromSearch(window.location.search), source: 'initial' as 'initial' | 'push' | 'pop' | 'replace', revision: 0 }));
  const practiceGame = practiceRoute.gameId;
  const view = practiceGame ? `practice:${practiceGame}` : client.room ? `room:${client.room.roomId}` : 'home';
  const previousView = useRef(view);
  const previousRouteRevision = useRef(practiceRoute.revision);
  const homePracticeEntry = useRef<{ gameId: PracticeGameId; origin: string | undefined; top: number; friendOrigin?: string } | null>(null);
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

  useEffect(() => {
    const onPopState = () => setPracticeRoute((current) => ({ gameId: practiceFromSearch(window.location.search), source: 'pop', revision: current.revision + 1 }));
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
      const gameId = fromView.startsWith('practice:') ? fromView.slice('practice:'.length) : null;
      const practice = gameId === homePracticeEntry.current?.gameId ? homePracticeEntry.current : null;
      const friend = fromView.startsWith('room:') ? homeFriendEntry.current : null;
      const findEntry = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
        .find((element) => !element.matches(':disabled') && !element.closest('[hidden]'));
      const exactEntry = practice?.friendOrigin ? findEntry(`button[data-friend-origin="${practice.friendOrigin}"]`)
        : practice?.origin ? findEntry(`button[data-practice-origin="${practice.origin}"]`)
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
      if (view.startsWith('practice:')) document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    }
  }, [view, practiceRoute]);

  function enterPractice(gameId: PracticeGameId, origin?: string, top = window.scrollY, friendOrigin?: string) {
    homePracticeEntry.current = { gameId, origin, top, ...(friendOrigin && { friendOrigin }) };
    homeFriendEntry.current = null;
    pushPracticeAddress(gameId);
    setPracticeRoute((current) => ({ gameId, source: 'push', revision: current.revision + 1 }));
  }

  function exitPractice() {
    if (leavePracticeAddress() === 'replace') setPracticeRoute((current) => ({ gameId: null, source: 'replace', revision: current.revision + 1 }));
  }

  if (practiceGame === 'twenty-four') return <TwentyFourPracticePage recoveredRoom={!!client.room} onExit={exitPractice} />;
  if (practiceGame === 'sokoban') return <SokobanPracticePage recoveredRoom={!!client.room} onExit={exitPractice} />;
  if (practiceGame === 'lights-out') return <LightsOutPracticePage recoveredRoom={!!client.room} onExit={exitPractice} />;
  if (practiceGame === 'texas-holdem') return <PokerPracticePage recoveredRoom={!!client.room} onExit={exitPractice} />;
  if (practiceGame) return <SoloPracticePage key={practiceGame} gameId={practiceGame} recoveredRoom={!!client.room} onExit={exitPractice}
    session={client.session} sessionLoading={client.loading} refreshSession={() => client.reconnect('session')} />;
  return client.room ? <RoomPage client={client} onPractice={(gameId) => {
    setHomeGame(gameId);
    enterPractice(gameId, `card:${gameId}`, homeFriendEntry.current?.top ?? 0,
      gameId === 'gomoku' ? homeFriendEntry.current?.origin ?? 'create:gomoku' : undefined);
  }} />
    : <HomePage client={client} initialGame={homeGame} onSelectGame={setHomeGame}
      onPractice={enterPractice} onFriendEntry={(origin) => { homeFriendEntry.current = { origin, top: window.scrollY }; }} />;
}
