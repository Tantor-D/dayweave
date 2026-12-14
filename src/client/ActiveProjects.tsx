import layout from './ActiveProjects.module.css';
import { ArrowUpToLine, ChevronDown, ChevronRight, GripVertical, Plus, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import {
  moveActiveProjectByOffset,
  pinActiveProjectToTop,
  projectLimit,
  projectNameLimit,
  reorderActiveProjects,
  type ActiveProject,
} from '../domain/active-projects';
import type { Workbench } from './application/useWorkbench';
import { useAppearance } from './presentations/Appearance';

interface Gesture {
  id: string;
  pointer: number;
  startX: number;
  startY: number;
  scroll: number;
  step: number;
  from: number;
  dragging: boolean;
  to: number;
  frame?: number;
}

export function ActiveProjects({ workbench: w }: { workbench: Workbench }) {
  const { controls: s } = useAppearance();
  const { activeProjects: items, activeProjectsCollapsed: collapsed } = w.preferences;
  const { projectDraft: draft, setProjectDraft: setDraft, preferencesLoaded } = w;
  const [editing, setEditing] = useState<ActiveProject>();
  const [drag, setDrag] = useState<{ id: string; delta: number; to: number }>();
  const gesture = useRef<Gesture | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(!!draft.trim());
  const positions = useRef<Map<Element, number> | null>(null);
  const focusAfterMove = useRef<HTMLElement | null>(null);
  const full = items.length >= projectLimit;
  const preview = drag ? reorderActiveProjects(items, drag.id, drag.to) : items;
  const editingNow = !!editing || !!drag || !!draft.trim();

  useLayoutEffect(() => {
    w.setProjectsEditing(editingNow);
    return () => w.setProjectsEditing(false);
  }, [editingNow, w.setProjectsEditing]);

  function closeAdd() {
    setDraft('');
    setAdding(false);
  }

  function rememberPositions() {
    if (!list.current || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    positions.current = new Map(
      Array.from(list.current.children, (row) => [row, row.getBoundingClientRect().top]),
    );
  }

  // Measure before reordering, then animate the remaining distance in the new DOM order.
  useLayoutEffect(() => {
    const focus = focusAfterMove.current;
    if (focus) {
      focus.focus({ preventScroll: true });
      focus.scrollIntoView({ block: 'nearest' });
      focusAfterMove.current = null;
    }
    positions.current?.forEach((top, row) => {
      row.getAnimations().forEach((animation) => animation.cancel());
      const distance = top - row.getBoundingClientRect().top;
      if (distance)
        row.animate([{ transform: 'translate3d(0,' + distance + 'px,0)' }, { transform: 'none' }], {
          duration: 200,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        });
    });
    positions.current = null;
  });

  function cancel() {
    if (!gesture.current) return;
    if (gesture.current.dragging) rememberPositions();
    if (gesture.current.frame) cancelAnimationFrame(gesture.current.frame);
    gesture.current = null;
    setDrag(undefined);
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') cancel();
    }
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', cancel);
    return () => {
      if (gesture.current?.frame) cancelAnimationFrame(gesture.current.frame);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', cancel);
    };
  }, []);

  function save(next: ActiveProject[]) {
    if (preferencesLoaded && next !== items) void w.updatePreferences({ activeProjects: next });
  }
  function rename() {
    const name = editing?.name.trim();
    if (editing && name && items.some((item) => item.id === editing.id && item.name !== name))
      save(items.map((item) => (item.id === editing.id ? { ...item, name } : item)));
    setEditing(undefined);
  }
  function begin(e: PointerEvent<HTMLLIElement>, from: number) {
    const target = (e.target as Element).closest('button,input');
    if (
      !preferencesLoaded ||
      !e.isPrimary ||
      e.button !== 0 ||
      gesture.current ||
      (target && !target.hasAttribute('data-move'))
    )
      return;
    const row = e.currentTarget;
    const handle = target?.getAttribute('data-move') === 'handle';
    (target ?? row).setPointerCapture(e.pointerId);
    const step = row.offsetHeight + parseFloat(getComputedStyle(list.current!).rowGap);
    const id = items[from].id;
    gesture.current = {
      id,
      pointer: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      scroll: list.current!.scrollTop,
      step,
      from,
      dragging: handle,
      to: from,
    };
    if (handle) setDrag({ id, delta: 0, to: from });
  }
  function move(e: PointerEvent<HTMLLIElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    const dy = e.clientY - g.startY;
    if (!g.dragging && Math.hypot(e.clientX - g.startX, dy) <= 4) return;
    g.dragging = true;
    if (g.frame) cancelAnimationFrame(g.frame);
    followPointer(g, e.clientY);
  }

  function followPointer(g: Gesture, y: number) {
    const box = list.current;
    if (!box || gesture.current !== g) return;
    const rect = box.getBoundingClientRect();
    const direction = y < rect.top + 12 ? -1 : y > rect.bottom - 12 ? 1 : 0;
    const before = box.scrollTop;
    if (direction) box.scrollTop += direction * 5;
    if (before !== box.scrollTop) g.frame = requestAnimationFrame(() => followPointer(g, y));
    const delta = y - g.startY + box.scrollTop - g.scroll;
    g.to = Math.max(0, Math.min(items.length - 1, g.from + Math.round(delta / g.step)));
    // Keep transformed rows inside the list's natural scroll range.
    setDrag({
      id: g.id,
      delta: Math.max(-g.from * g.step, Math.min(delta, (items.length - 1 - g.from) * g.step)),
      to: g.to,
    });
  }
  function end(e: PointerEvent<HTMLLIElement>, item: ActiveProject) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    if (!g.dragging) setEditing(item);
    else {
      rememberPositions();
      if (g.frame) cancelAnimationFrame(g.frame);
      save(reorderActiveProjects(items, g.id, g.to));
    }
    gesture.current = null;
    setDrag(undefined);
  }
  function clearInteraction() {
    cancel();
    setEditing(undefined);
  }
  useEffect(() => {
    if (collapsed) clearInteraction();
  }, [collapsed]);

  function toggle() {
    if (!collapsed) {
      clearInteraction();
      if (!draft.trim()) closeAdd();
    }
    void w.updatePreferences({ activeProjectsCollapsed: !collapsed });
  }

  return (
    <section className={[s.projects, layout.projects].join(' ')} aria-label="当前主项目">
      <header>
        <strong>当前主项目</strong>
        {collapsed && items.length > 0 ? (
          <>
            <button
              disabled={!preferencesLoaded}
              className={layout.summary}
              title={items[0].name}
              onClick={toggle}
            >
              #1 {items[0].name}
            </button>
            {items.length > 1 && <small>+{items.length - 1}</small>}
          </>
        ) : (
          <small>{items.length}</small>
        )}
        <button
          disabled={!preferencesLoaded || full}
          title={full ? '已达 ' + projectLimit + ' 个项目上限' : undefined}
          aria-label="添加主项目"
          onPointerDown={(e) => {
            // Keep blur from closing the empty input before click can toggle it.
            if (document.activeElement === addInput.current) e.preventDefault();
          }}
          onClick={() => {
            if (!collapsed && adding) {
              if (draft.trim()) addInput.current?.focus();
              else closeAdd();
              return;
            }
            setAdding(true);
            if (collapsed) toggle();
          }}
        >
          <Plus size={16} />
        </button>
        <button
          disabled={!preferencesLoaded}
          aria-expanded={!collapsed}
          aria-label={collapsed ? '展开当前主项目' : '折叠当前主项目'}
          onClick={toggle}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        </button>
      </header>
      {!collapsed && (
        <>
          {!items.length && <p>把正在推进的项目放在手边。</p>}
          <ol ref={list} data-dragging={!!drag}>
            {items.map((item, index) => {
              const rank = preview.indexOf(item) + 1;
              const moving = drag?.id === item.id;
              const shift = moving ? drag.delta : (rank - 1 - index) * (gesture.current?.step ?? 0);
              return (
                <li
                  key={item.id}
                  className={s.projectRow}
                  data-moving={moving}
                  style={{
                    transform: drag
                      ? 'translate3d(0,' + shift + 'px,0)' + (moving ? ' scale(1.015)' : '')
                      : undefined,
                  }}
                  onPointerDown={(e) => begin(e, index)}
                  onPointerMove={move}
                  onPointerUp={(e) => end(e, item)}
                  onPointerCancel={cancel}
                  onLostPointerCapture={cancel}
                  onKeyDown={(e) => {
                    const target = e.target as HTMLElement;
                    if (
                      gesture.current ||
                      !target.dataset.move ||
                      (!e.altKey && target.dataset.move !== 'handle')
                    )
                      return;
                    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                    e.preventDefault();
                    const next = moveActiveProjectByOffset(
                      items,
                      item.id,
                      e.key === 'ArrowUp' ? -1 : 1,
                    );
                    if (next === items) return;
                    rememberPositions();
                    focusAfterMove.current = target;
                    save(next);
                  }}
                >
                  <button
                    disabled={!preferencesLoaded}
                    data-move="handle"
                    aria-label={'排序项目 ' + item.name}
                    title="拖动排序，或用 ↑ ↓ 移动"
                  >
                    <GripVertical size={15} />
                  </button>
                  <span className={s.projectRank} data-first={rank === 1}>
                    {rank}
                  </span>
                  {editing?.id === item.id ? (
                    <input
                      disabled={!preferencesLoaded}
                      autoFocus
                      aria-label="编辑项目名"
                      maxLength={projectNameLimit}
                      value={editing.name}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                      onBlur={rename}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                        if (e.key === 'Escape') setEditing(undefined);
                        if (e.key === 'Enter') e.currentTarget.blur();
                      }}
                    />
                  ) : (
                    <button
                      disabled={!preferencesLoaded}
                      data-move="name"
                      title={item.name}
                      onClick={(e) => {
                        if (e.detail === 0) setEditing(item);
                      }}
                    >
                      {item.name}
                    </button>
                  )}
                  {rank > 1 && (
                    <button
                      disabled={!preferencesLoaded}
                      data-action
                      aria-label={'置顶项目 ' + item.name}
                      title="置顶"
                      onClick={() => {
                        rememberPositions();
                        save(pinActiveProjectToTop(items, item.id));
                        list.current!.scrollTop = 0;
                      }}
                    >
                      <ArrowUpToLine size={14} />
                    </button>
                  )}
                  <button
                    disabled={!preferencesLoaded}
                    data-action
                    aria-label={'移除项目 ' + item.name}
                    title="移除"
                    onClick={() => save(items.filter((i) => i.id !== item.id))}
                  >
                    <X size={14} />
                  </button>
                </li>
              );
            })}
          </ol>
          {adding && !full && (
            <input
              autoFocus
              disabled={!preferencesLoaded}
              ref={addInput}
              maxLength={projectNameLimit}
              aria-label="新项目名"
              placeholder="记一个并行项目，回车添加…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => {
                if (!draft.trim()) closeAdd();
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
                if (e.key === 'Escape') closeAdd();
                if (e.key === 'Enter' && draft.trim()) {
                  save([...items, { id: crypto.randomUUID(), name: draft.trim() }]);
                  setDraft('');
                  if (items.length + 1 >= projectLimit) setAdding(false);
                  requestAnimationFrame(() => {
                    if (list.current) list.current.scrollTop = list.current.scrollHeight;
                  });
                }
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
