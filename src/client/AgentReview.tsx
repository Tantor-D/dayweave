import { lazy, Suspense } from 'react';

const Review = lazy(() => import('../agent-flow/web/main'));

export function AgentReview({ date }: { date: string }) {
  return (
    <Suspense fallback={<p role="status">正在打开 AI 工作回顾…</p>}>
      <Review initialDate={date} />
    </Suspense>
  );
}
