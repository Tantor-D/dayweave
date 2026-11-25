import type { RestPeriod } from '../domain/rest-periods';
import { useAppearance } from './presentations/Appearance';
import { today } from './time';
import styles from './RestPeriodSettings.module.css';

const week = [1, 2, 3, 4, 5, 6, 0];
const dayNames = ['日', '一', '二', '三', '四', '五', '六'];
const weekly = (): Extract<RestPeriod['schedule'], { kind: 'weekly' }> => ({
  kind: 'weekly',
  weekdays: [...week],
  exceptions: [],
});

function Hours({
  hours,
  change,
}: {
  hours: RestPeriod['hours'];
  change: (hours: RestPeriod['hours']) => void;
}) {
  return (
    <div className={styles.times}>
      <label>
        开始时间
        <input
          required
          value={hours.start}
          placeholder="12:30"
          onChange={(e) => change({ ...hours, start: e.target.value })}
        />
      </label>
      <label>
        结束时间
        <input
          required
          value={hours.end}
          placeholder="14:00"
          onChange={(e) => change({ ...hours, end: e.target.value })}
        />
      </label>
    </div>
  );
}

export function RestPeriodSettings({
  rules,
  change,
}: {
  rules: RestPeriod[];
  change: (rules: RestPeriod[]) => void;
}) {
  const { controls: s } = useAppearance();
  const update = (rule: RestPeriod) =>
    change(rules.map((item) => (item.id === rule.id ? rule : item)));
  return (
    <section className={styles.section}>
      <h3>休息时段</h3>
      <p className={s.hint}>时间栏会标出这些时段，仍可照常安排任务。</p>
      {rules.map((rule, index) => {
        const schedule = rule.schedule;
        return (
          <fieldset key={rule.id} className={styles.rule}>
            <legend>{rule.name || '新时段'}</legend>
            <label>
              时段名称
              <input
                required
                value={rule.name}
                onChange={(e) => update({ ...rule, name: e.target.value })}
              />
            </label>
            <Hours hours={rule.hours} change={(hours) => update({ ...rule, hours })} />
            <label>
              重复方式
              <select
                value={schedule.kind}
                onChange={(e) =>
                  update({
                    ...rule,
                    schedule:
                      e.target.value === 'weekly' ? weekly() : { kind: 'once', date: today() },
                  })
                }
              >
                <option value="weekly">每周重复</option>
                <option value="once">仅此日期</option>
              </select>
            </label>
            {schedule.kind === 'once' ? (
              <label>
                生效日期
                <input
                  required
                  type="date"
                  value={schedule.date}
                  onChange={(e) =>
                    update({ ...rule, schedule: { ...schedule, date: e.target.value } })
                  }
                />
              </label>
            ) : (
              <>
                <div className={styles.days} role="group" aria-label="重复星期">
                  {week.map((day) => (
                    <label className={s.checkRow} key={day}>
                      <input
                        type="checkbox"
                        checked={schedule.weekdays.includes(day)}
                        onChange={(e) =>
                          update({
                            ...rule,
                            schedule: {
                              ...schedule,
                              weekdays: e.target.checked
                                ? [...schedule.weekdays, day]
                                : schedule.weekdays.filter((d) => d !== day),
                            },
                          })
                        }
                      />
                      周{dayNames[day]}
                    </label>
                  ))}
                </div>
                {schedule.exceptions.map((item, i) => {
                  const edit = (next: typeof item) =>
                    update({
                      ...rule,
                      schedule: {
                        ...schedule,
                        exceptions: schedule.exceptions.map((old, j) => (j === i ? next : old)),
                      },
                    });
                  return (
                    <fieldset key={i} className={styles.rule}>
                      <legend>单日例外 {i + 1}</legend>
                      <label>
                        例外日期
                        <input
                          required
                          type="date"
                          value={item.date}
                          onChange={(e) => edit({ ...item, date: e.target.value })}
                        />
                      </label>
                      <label>
                        当天安排
                        <select
                          value={item.hours ? 'change' : 'skip'}
                          onChange={(e) =>
                            edit({
                              ...item,
                              hours: e.target.value === 'change' ? { ...rule.hours } : null,
                            })
                          }
                        >
                          <option value="skip">当天跳过</option>
                          <option value="change">调整时段</option>
                        </select>
                      </label>
                      {item.hours && (
                        <Hours hours={item.hours} change={(hours) => edit({ ...item, hours })} />
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          update({
                            ...rule,
                            schedule: {
                              ...schedule,
                              exceptions: schedule.exceptions.filter((_, j) => j !== i),
                            },
                          })
                        }
                      >
                        移除例外
                      </button>
                    </fieldset>
                  );
                })}
                <button
                  type="button"
                  onClick={() =>
                    update({
                      ...rule,
                      schedule: {
                        ...schedule,
                        exceptions: [...schedule.exceptions, { date: '', hours: null }],
                      },
                    })
                  }
                >
                  添加单日例外
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={'删除时段 ' + (rule.name || index + 1)}
              onClick={() => change(rules.filter((item) => item.id !== rule.id))}
            >
              删除时段
            </button>
          </fieldset>
        );
      })}
      <button
        type="button"
        onClick={() =>
          change([
            ...rules,
            {
              id: crypto.randomUUID(),
              name: '',
              hours: { start: '12:30', end: '14:00' },
              schedule: weekly(),
            },
          ])
        }
      >
        添加休息时段
      </button>
    </section>
  );
}
