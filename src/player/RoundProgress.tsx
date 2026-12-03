import { useEffect, useRef } from 'react';

export default function RoundProgress({points,total,remaining,closed}: {
  points: number; total: number; remaining: number; closed: boolean;
}) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // A phone keyboard can pan the visible viewport inside the layout viewport.
    const followKeyboard = () => bar.current?.style.setProperty('--keyboard-pan',viewport.scale === 1 ? viewport.offsetTop+'px' : '0px');
    followKeyboard();
    viewport.addEventListener('resize',followKeyboard);
    viewport.addEventListener('scroll',followKeyboard);
    return () => {
      viewport.removeEventListener('resize',followKeyboard);
      viewport.removeEventListener('scroll',followKeyboard);
    };
  },[]);
  const seconds = Math.max(0,Math.ceil(remaining/1000));
  const time = Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  return <div className="pl-progress" ref={bar} role="group" aria-label="Round progress">
    <span>Points <strong>{points}<small> / {total}</small></strong></span>
    {closed ? <strong>Scoring closed</strong> :
      <span className={seconds<=60 ? 'pl-last-minute' : undefined}>Time left <strong className="pl-time" role="timer" aria-live="off">{time}</strong></span>}
  </div>;
}
