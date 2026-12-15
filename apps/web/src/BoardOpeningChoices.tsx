import './tabletop.css';
import { Check } from 'lucide-react';
import { useId } from 'react';
import { difficultyNames, type PracticeDifficulty } from './practice-difficulty';
import type { SoloGameId } from './solo-ai';
import type { SoloStarter } from './solo-progress';

type OpeningChoiceProps = {
  starter: SoloStarter;
  difficulty: PracticeDifficulty;
  onStarter: (value: SoloStarter) => void;
  onDifficulty: (value: PracticeDifficulty) => void;
  modelSource: 'browser' | 'server';
};

function GomokuOpeningChoices({ starter, difficulty, onStarter, onDifficulty, modelSource }: OpeningChoiceProps) {
  const modelNote = useId();
  return <>
    <fieldset className="practice-color-choices">
      <legend className="solo-preview-accessible">你的执子</legend>
      <div className="practice-color-pair">
        {(['human', 'computer'] as const).map(side => <label key={side}>
          <input type="radio" name="practice-starter" checked={starter === side} onChange={() => onStarter(side)} />
          <span className="practice-stone-sample" aria-hidden="true"><i className={`turn-stone ${side === 'human' ? 'black' : 'white'}`}><Check size={13} strokeWidth={2.6} /></i></span>
          <span className="practice-color-caption"><strong>{side === 'human' ? '执黑' : '执白'}</strong> <small>{side === 'human' ? '先手' : '后手'}</small></span>
        </label>)}
      </div>
    </fieldset>
    <fieldset className="practice-difficulty">
      <legend>难度</legend>
      <div className="practice-difficulty-options">
        {(['easy', 'thoughtful', 'hell'] as const).map(level => <label key={level}>
          <input type="radio" name="practice-difficulty" checked={difficulty === level} onChange={() => onDifficulty(level)}
            aria-describedby={level === 'hell' && difficulty === 'hell' ? modelNote : undefined} />
          <span className="practice-level-name"><Check size={15} strokeWidth={2.4} aria-hidden="true" />{difficultyNames[level]}</span>
        </label>)}
        {difficulty === 'hell' && <small id={modelNote} className="practice-model-note">
          {modelSource === 'browser' ? <>首次加载<br /> 约 10 MB</> : <>首次开局<br /> 需加载模型</>}
        </small>}
      </div>
    </fieldset>
  </>;
}

export function BoardOpeningChoices({ gameId, ...choices }: OpeningChoiceProps & { gameId: SoloGameId }) {
  const { difficulty, onDifficulty, starter, onStarter } = choices;
  if (gameId === 'gomoku') return <GomokuOpeningChoices {...choices} />;
  if (gameId === 'connect-four' || gameId === 'reversi') return <>
    <fieldset className="tabletop-choice">
      <legend>你的棋子</legend>
      {(['human', 'computer'] as const).map(side => <label key={side}>
        <input type="radio" name="practice-starter" checked={starter === side} onChange={() => onStarter(side)} />
        <span><i aria-hidden="true" />{gameId === 'reversi' ? (side === 'human' ? '执黑' : '执白') : (side === 'human' ? '执白' : '执红')} <small>{side === 'human' ? '先手' : '后手'}</small></span>
      </label>)}
    </fieldset>
    <fieldset className="tabletop-choice">
      <legend>难度</legend>
      {(['easy', 'thoughtful'] as const).map(level => <label key={level}>
        <input type="radio" name="practice-difficulty" checked={difficulty === level} onChange={() => onDifficulty(level)} />
        <span>{difficultyNames[level]}</span>
      </label>)}
    </fieldset>
  </>;
  return <>
    <fieldset className="ui-choice-grid">
      <legend>难度</legend>
      <label><input type="radio" name="practice-difficulty" checked={difficulty === 'easy'} onChange={() => onDifficulty('easy')} />轻松</label>
      <label><input type="radio" name="practice-difficulty" checked={difficulty === 'thoughtful'} onChange={() => onDifficulty('thoughtful')} />认真</label>
    </fieldset>
    <fieldset className="ui-choice-grid">
      <legend>谁先手</legend>
      <label><input type="radio" name="practice-starter" checked={starter === 'human'} onChange={() => onStarter('human')} />我先手</label>
      <label><input type="radio" name="practice-starter" checked={starter === 'computer'} onChange={() => onStarter('computer')} />电脑先手</label>
    </fieldset>
  </>;
}
