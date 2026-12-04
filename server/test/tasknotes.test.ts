import { describe, expect, it } from 'vitest';
import { docToMarkdown as docToMd, markdownToDoc } from '../src/doc/markdown.js';
import { addTaskNote, changeTaskNote, taskCount, tasksOf, type NoteRow } from '../src/doc/tasks.js';

const fromMd = (md: string): NoteRow => ({ id: 'n1', kind: 'text', updatedAt: 'x', bodyJson: JSON.stringify(markdownToDoc(md, false).doc) });
const again = (doc: unknown): NoteRow => ({ id: 'n1', kind: 'text', updatedAt: 'x', bodyJson: JSON.stringify(doc) });

describe('notas sueltas bajo una tarea', () => {
  const md = ['- [ ] Tarea', '  - [ ] Subtarea', '  - nota de prueba', '    - otra más dentro', '- [x] Otra', '  Un párrafo sangrado con [[Enlace]]'].join('\n');

  it('se leen como notas de la tarea y no como tareas', () => {
    const r = fromMd(md);
    const tasks = tasksOf(r);
    expect(tasks.map((t) => t.title)).toEqual(['Tarea', 'Subtarea', 'Otra']);
    expect(taskCount(r).total).toBe(3);
    expect(tasks[0].notes).toEqual([
      { text: 'nota de prueba', source: 'nota de prueba', depth: 0, at: 1 },
      { text: 'otra más dentro', source: 'otra más dentro', depth: 1, at: 1 },
    ]);
    expect(tasks[1].notes).toEqual([]);
    expect(tasks[2].notes).toEqual([{ text: 'Un párrafo sangrado con Enlace', source: 'Un párrafo sangrado con [[Enlace]]', depth: 0, at: 0 }]);
  });

  it('también vale «* nota» y el orden con las subtareas', () => {
    const [t] = tasksOf(fromMd(['* [ ] Tarea', '   * antes', '   * [ ] Subtarea', '   * nota de prueba'].join('\n')));
    expect(t.notes.map((n) => [n.text, n.at])).toEqual([
      ['antes', 0],
      ['nota de prueba', 1],
    ]);
  });

  it('se añaden, cambian y quitan', () => {
    const r = fromMd(['- [ ] Tarea', '  - [ ] Subtarea'].join('\n'));
    const [t] = tasksOf(r);
    const added = again(addTaskNote(r, t, 'llamar antes de las **10**'));
    expect(docToMd(JSON.parse(added.bodyJson!))).toBe(['- [ ] Tarea', '  - [ ] Subtarea', '  - llamar antes de las **10**'].join('\n'));
    const [t2] = tasksOf(added);
    const twice = again(addTaskNote(added, t2, 'y otra'));
    expect(tasksOf(twice)[0].notes.map((n) => n.text)).toEqual(['llamar antes de las 10', 'y otra']);
    const changed = again(changeTaskNote(twice, tasksOf(twice)[0], 1, 'cambiada'));
    expect(tasksOf(changed)[0].notes.map((n) => n.text)).toEqual(['llamar antes de las 10', 'cambiada']);
    const gone = again(changeTaskNote(changed, tasksOf(changed)[0], 0, ''));
    const gone2 = again(changeTaskNote(gone, tasksOf(gone)[0], 0, ' '));
    expect(docToMd(JSON.parse(gone2.bodyJson!))).toBe(['- [ ] Tarea', '  - [ ] Subtarea'].join('\n'));
  });
});
