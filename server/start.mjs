import { createServer } from './app.mjs'

const port = Number(process.env.PORT || 37861)
const server = createServer({ dbPath: process.env.DN_DB_PATH || undefined })
server.listen(port, '127.0.0.1', () => {
  console.log(`DN 杭州创营本地演示  http://127.0.0.1:${server.address().port}/`)
})

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())
