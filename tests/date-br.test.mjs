import test from 'node:test';
import assert from 'node:assert/strict';
import {validIso,formatBR,weekdayBR,longBR,parseBR,maskBR} from '../src/date-br.mjs';

test('datas do agendamento aparecem como dia/mês/ano', () => {
  assert.equal(formatBR('2026-12-15'), '15/12/2026');
  assert.equal(formatBR('2027-01-05'), '05/01/2027');
  assert.equal(weekdayBR('2026-12-15'), 'terça-feira');
  assert.equal(weekdayBR('2026-12-13'), 'domingo');
  assert.equal(longBR('2026-12-19'), 'sábado, 19/12/2026');
  assert.equal(formatBR(''), '');
  assert.equal(longBR(null), '');
});

test('só aceita dias que existem', () => {
  assert.equal(validIso('2028-02-29'), true);
  assert.equal(validIso('2027-02-29'), false);
  assert.equal(validIso('2026-13-01'), false);
  assert.equal(validIso('15/12/2026'), false);
  assert.equal(validIso(undefined), false);
});

test('data digitada dd/mm/aaaa vira o formato do banco', () => {
  assert.equal(parseBR('15/03/1990'), '1990-03-15');
  assert.equal(parseBR(' 01/12/2000 '), '2000-12-01');
  assert.equal(parseBR('31/02/1990'), null);
  assert.equal(parseBR('03/15/1990'), null, 'mês 15 não existe: a ordem americana é recusada');
  assert.equal(parseBR('15/03/90'), null);
  assert.equal(parseBR(''), null);
});

test('as barras entram sozinhas enquanto a cliente digita', () => {
  assert.equal(maskBR('1'), '1');
  assert.equal(maskBR('15'), '15');
  assert.equal(maskBR('150'), '15/0');
  assert.equal(maskBR('1503'), '15/03');
  assert.equal(maskBR('15031'), '15/03/1');
  assert.equal(maskBR('15031990'), '15/03/1990');
  assert.equal(maskBR('15/03/'), '15/03');
  assert.equal(maskBR('15/03/19901'), '15/03/1990');
  assert.equal(maskBR('ab'), '');
});
