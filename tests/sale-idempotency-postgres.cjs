'use strict';

const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');

const [psql, port] = process.argv.slice(2);
assert.ok(psql && /^\d{1,5}$/.test(port ?? ''), 'Passe psql.exe e a porta do banco sintético local.');
const connection = ['-XqAtw', '-h', '127.0.0.1', '-p', port, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'];
const names = 'ide-' + randomUUID().slice(0,8);
const sellerA = '00000000-0000-4000-8000-000000000002';
const sellerB = '00000000-0000-4000-8000-000000000005';
const buyer = '00000000-0000-4000-8000-000000000007';
const assistantRoute = 'create_assisted_sale_for_assistant';
const standardRoute = 'create_assisted_sale';
const orderFields = "'Cliente ficticio','550000000001','Retirada ficticia','pix','pending',null";
const fixtureItem = '[{"id":"fixture-pin-item","quantity":1}]';
const oneOrder = { orders:1, items:1, units:1, subtotal:100, discount:4, total:96, audit:1 };
const twoOrders = { orders:2, items:2, units:2, subtotal:200, discount:8, total:192, audit:2 };
const empty = { orders:0, items:0, units:0, subtotal:0, discount:0, total:0, audit:0 };

function query(sql) {
  return new Promise((resolve,reject) => {
    const child = spawn(psql,connection, {windowsHide:true,env:{...process.env,PGCLIENTENCODING:'UTF8'}});
    let out='', err='';
    child.stdout.setEncoding('utf8').on('data', chunk => out+=chunk);
    child.stderr.setEncoding('utf8').on('data', chunk => err+=chunk);
    child.on('error',reject);
    child.stdin.on('error',reject);
    child.on('close',status => status===0 ? resolve(out.trim().split(/\r?\n/).filter(Boolean)) : reject(new Error(err)));
    child.stdin.end(sql);
  });
}

function staff(seller = sellerA, aal = 'aal2', role = 'authenticated', route = assistantRoute) {
  return `
    set statement_timeout='15s';
    set request.method='POST'; set request.headers='{}'; set request.path='/rpc/${route}';
    set request.jwt.claims='${JSON.stringify({sub:seller,aal,live:true})}';
    set role ${role};
  `;
}

function sale(key, notes, {items=fixtureItem, discount='4', pin="'86753091'"} = {}) {
  return `select public.${assistantRoute}('${key}'::uuid,'Tawane',${orderFields},
    '${items}'::jsonb,${discount},0,${pin},'${notes}');`;
}

async function submit(key, notes, options, actor = sellerA) {
  const [result] = await query(staff(actor) + sale(key, notes, options));
  return JSON.parse(result);
}

async function stats(notes) {
  const [value] = await query(`
    with selected as (select * from public.orders where notes='${notes}')
    select json_build_object(
      'orders',(select count(*) from selected),
      'items',(select count(*) from public.order_items i join selected o on o.id=i.order_id),
      'units',(select coalesce(sum(i.quantity),0) from public.order_items i join selected o on o.id=i.order_id),
      'subtotal',(select coalesce(sum(subtotal_amount),0) from selected),
      'discount',(select coalesce(sum(discount_amount),0) from selected),
      'total',(select coalesce(sum(total_amount),0) from selected),
      'audit',(select count(*) from private.discount_pin_audit a join selected o on o.id=a.order_id));
  `);
  return JSON.parse(value);
}

async function records(key) {
  return query(`select seller_id||':'||order_id from private.assisted_sale_operations where operation_id='${key}' order by seller_id;`);
}

async function waitFor(condition) {
  for (let attempt=0;attempt<80;attempt++) {
    const [seen]=await query(`select ${condition};`);
    if (seen==='t') return;
    await delay(35);
  }
  assert.fail('A espera transacional esperada não foi observada.');
}

async function concurrent(count) {
  const key=randomUUID(), notes=names+'-concurrent-'+count;
  const leader=notes+'-leader', followers=notes+'-peer';
  const first=query(staff()+`set application_name='${leader}'; begin;`+sale(key,notes)+'select pg_sleep(3); commit;');
  await waitFor(`exists(select 1 from pg_stat_activity where application_name='${leader}' and wait_event='PgSleep')`);
  const rest=Array.from({length:count-1},()=>query(staff()+`set application_name='${followers}';`+sale(key,notes)));
  await waitFor(`(select count(*) from pg_stat_activity where application_name='${followers}' and wait_event_type='Lock')=${count-1}`);
  const answers=(await Promise.all([first,...rest])).map(([value])=>JSON.parse(value));
  assert.match(answers[0],/^[0-9a-f-]{36}$/);
  assert.equal(new Set(answers).size,1);
  assert.deepEqual(await records(key),[sellerA+':'+answers[0]]);
  const counts=await stats(notes);
  assert.deepEqual(counts,oneOrder);
  console.log(`Concorrência real (${count} sessões, ${count-1} esperando pela transação):`,counts);
}

async function main() {
  const [dataDir]=await query('show data_directory;');
  assert.match(dataDir.replaceAll('\\','/'),/\/emporio-dedup-[a-f0-9]{8}$/i,'Somente cluster sintético descartável.');
  assert.deepEqual(await query("select count(*) from public.products where id='fixture-pin-item';"),['1']);

  await concurrent(2);
  await concurrent(6);

  const replay=randomUUID(), replayNotes=names+'-replay';
  await query(staff()+sale(replay,replayNotes)); // O cliente descarta a resposta de um commit confirmado.
  const [saved]=await records(replay);
  const recorded=saved.slice(sellerA.length+1);
  const retried=await submit(replay,replayNotes,{discount:'4.000',pin:'null',items:'[{"quantity":1,"id":"fixture-pin-item"}]'});
  assert.equal(retried,recorded);
  assert.deepEqual(await stats(replayNotes),oneOrder);
  assert.deepEqual(await query(`select event_type||':'||applied_percent from private.discount_pin_audit where order_id='${recorded}';`),['authorized:4.0000']);
  console.log('Perda de resposta e nova tentativa com PIN excluído da comparação:',await stats(replayNotes));

  const conflictNotes=names+'-different-data';
  assert.equal((await submit(replay,conflictNotes)).code,'SALE_OPERATION_CONFLICT');
  assert.deepEqual(await stats(conflictNotes),empty);
  assert.deepEqual(await stats(replayNotes),oneOrder);
  console.log('Mesma chave com dados diferentes: rejeitada; zero novos registros.');

  const other=await submit(replay,replayNotes,undefined,sellerB);
  assert.notEqual(other,recorded);
  assert.deepEqual(await records(replay),[sellerA+':'+recorded,sellerB+':'+other]);
  assert.deepEqual(await stats(replayNotes),twoOrders);
  console.log('Mesma chave por dois vendedores: IDs separados e um pedido por vendedor:', await stats(replayNotes));

  for(const [seller,aal,role] of [[sellerA,'aal1','authenticated'],[buyer,'aal2','authenticated'],[null,'aal1','anon']]) {
    await assert.rejects(query(staff(seller,aal,role)+sale(replay,replayNotes)),/42501/);
    await assert.rejects(query(staff(seller,aal,role)+sale(randomUUID(),names+'-denied')),/42501/);
  }
  assert.deepEqual(await stats(names+'-denied'),empty);
  assert.deepEqual(await stats(replayNotes),twoOrders);
  await assert.rejects(query(staff()+'select count(*) from private.assisted_sale_operations;'),/42501/);
  console.log('Acesso negado sem MFA, cliente e anônimo; leitura direta da tabela negada.');

  const invalid=randomUUID(), invalidNotes=names+'-invalid';
  await assert.rejects(query(staff()+sale(invalid,invalidNotes,{items:'[{"id":"fixture-pin-item","quantity":0}]'})),/22023|P0001/);
  assert.deepEqual(await records(invalid),[]);
  assert.deepEqual(await stats(invalidNotes),empty);
  assert.match(await submit(invalid,invalidNotes),/^[0-9a-f-]{36}$/);
  assert.deepEqual(await stats(invalidNotes),oneOrder);
  console.log('Falha de validação e correção com mesma chave:',await stats(invalidNotes));

  const rollback=randomUUID(), rollbackNotes=names+'-rollback';
  const [undone]=await query(staff()+'begin;'+sale(rollback,rollbackNotes)+'rollback;');
  assert.deepEqual(await records(rollback),[]);
  assert.deepEqual(await stats(rollbackNotes),empty);
  assert.deepEqual(await query(`select count(*) from private.discount_pin_audit where order_id='${JSON.parse(undone)}';`),['0']);
  const afterRollback=await submit(rollback,rollbackNotes);
  assert.notEqual(afterRollback,JSON.parse(undone));
  assert.deepEqual(await records(rollback),[sellerA+':'+afterRollback]);
  assert.deepEqual(await stats(rollbackNotes),oneOrder);
  console.log('Rollback após criação e nova tentativa:',await stats(rollbackNotes));

  const rejected=randomUUID(), rejectedNotes=names+'-pin-rejected';
  const [before]=await query(`select count(*) from private.discount_pin_audit where staff_user_id='${sellerA}' and event_type='invalid';`);
  const malformed=await submit(rejected,rejectedNotes,{pin:"'10000000'"});
  assert.equal(malformed.code,'DISCOUNT_PIN_INVALID');
  assert.deepEqual(await records(rejected),[]);
  assert.deepEqual(await stats(rejectedNotes),empty);
  const [after]=await query(`select count(*) from private.discount_pin_audit where staff_user_id='${sellerA}' and event_type='invalid';`);
  assert.equal(Number(after),Number(before)+1);
  await submit(rejected,rejectedNotes);
  assert.deepEqual(await stats(rejectedNotes),oneOrder);
  console.log('PIN incorreto: uma auditoria de falha, zero pedidos; PIN válido na mesma chave: um pedido e uma autorização.');

  const twin=names+'-legitimate-twins';
  assert.notEqual(await submit(randomUUID(),twin),await submit(randomUUID(),twin));
  assert.deepEqual(await stats(twin),twoOrders);
  console.log('Vendas legítimas idênticas com chaves distintas:',await stats(twin));

  const legacy=names+'-legacy';
  const calls=[
    [assistantRoute,`'Tawane',${orderFields},'${fixtureItem}'::jsonb,4,0,'86753091','${legacy}'`],
    [standardRoute,`${orderFields},'${fixtureItem}'::jsonb,4,0,'86753091','${legacy}'`],
    [standardRoute,`${orderFields},'${fixtureItem}'::jsonb,4,'${legacy}'`],
  ];
  for(const [route,args] of calls){
    const [response,status]=await query(staff(sellerA,'aal2','authenticated',route)+
      `begin; select public.${route}(${args}); select current_setting('response.status'); rollback;`);
    assert.equal(JSON.parse(response).code,'SALE_TERMINAL_OUTDATED');
    assert.equal(status,'409');
  }
  assert.deepEqual(await stats(legacy),empty);
  console.log('Três assinaturas anteriores rejeitadas com 409: zero pedidos, itens, valores e auditorias.');
}

main().catch(error=>{console.error(error);process.exitCode=1;});
