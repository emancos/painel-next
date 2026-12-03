/**
 * Rotina de retenção/anonimização LGPD para o histórico de senhas (tickets_history).
 * Remove customer_name e customer_doc de registros mais antigos que LGPD_RETENTION_DAYS (padrão: 90 dias),
 * preservando integralmente as métricas operacionais e estatísticas.
 */
import postgres from 'postgres'

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  console.error('❌ DATABASE_URL não definida.')
  process.exit(1)
}

const retentionDays = Math.max(1, parseInt(process.env.LGPD_RETENTION_DAYS || '90', 10) || 90)
const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000)

const sql = postgres(connectionString, { max: 1 })

async function run() {
  console.log(`🔒 Iniciando anonimização LGPD para registros anteriores a ${cutoffDate.toISOString()} (${retentionDays} dias)...`)

  const result = await sql`
    UPDATE tickets_history
    SET customer_name = NULL,
        customer_doc = NULL
    WHERE created_at < ${cutoffDate}
      AND (customer_name IS NOT NULL OR customer_doc IS NOT NULL)
    RETURNING id
  `

  console.log(`✅ Anonimização LGPD concluída: ${result.length} registro(s) anonimizado(s).`)
}

run()
  .catch((err) => {
    console.error('❌ Erro na rotina de anonimização LGPD:', err)
    process.exit(1)
  })
  .finally(async () => {
    await sql.end()
    process.exit(0)
  })
