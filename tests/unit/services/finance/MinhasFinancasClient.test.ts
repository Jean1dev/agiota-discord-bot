import axios from 'axios'
import { env } from '../../../../src/config/env'
import {
  createAppCategory,
  fetchAppCategories,
  MinhasFinancasError,
  pushAppTransactions,
} from '../../../../src/services/finance/MinhasFinancasClient'

jest.mock('axios')
jest.mock('../../../../src/config/env', () => ({
  env: { MINHAS_FINANCAS_API_URL: 'https://app.test', MINHAS_FINANCAS_API_TOKEN: 'mf_segredo' },
}))

const request = axios.request as jest.Mock
const appEnv = env as { MINHAS_FINANCAS_API_TOKEN: string | undefined }

describe('MinhasFinancasClient', () => {
  beforeEach(() => {
    request.mockReset()
    appEnv.MINHAS_FINANCAS_API_TOKEN = 'mf_segredo'
  })

  it('não chama a API sem token configurado', async () => {
    appEnv.MINHAS_FINANCAS_API_TOKEN = undefined
    await expect(fetchAppCategories()).rejects.toThrow('MINHAS_FINANCAS_API_TOKEN')
    expect(request).not.toHaveBeenCalled()
  })

  it('envia o token e os dados para cada rota', async () => {
    request.mockResolvedValueOnce({ data: { categories: [{ id: 'a' }] } })
    expect(await fetchAppCategories()).toEqual([{ id: 'a' }])
    request.mockResolvedValue({ data: {} })
    await createAppCategory({ type: 'expense', name: 'Mecanica' })
    await pushAppTransactions('organizze', [])

    expect(request.mock.calls.map(([c]) => [c.method, c.url, c.data])).toEqual([
      ['GET', 'https://app.test/api/v1/categories', undefined],
      ['POST', 'https://app.test/api/v1/categories', { type: 'expense', name: 'Mecanica' }],
      ['PUT', 'https://app.test/api/v1/transactions', { source: 'organizze', items: [] }],
    ])
    expect(request.mock.calls[0][0].headers.Authorization).toBe('Bearer mf_segredo')
  })

  it.each([
    [{ response: { status: 401, data: {} } }, 'token recusado'],
    [{ response: { status: 422, data: { error: 'Informe o nome.' } } }, 'respondeu 422: Informe o nome.'],
    [{ response: { status: 502, data: '<html>' } }, 'respondeu 502'],
    [{ code: 'ECONNABORTED' }, 'sem resposta do minhas-finanças (ECONNABORTED)'],
  ])('traduz a falha sem expor a requisição: %j', async (failure, expected) => {
    request.mockRejectedValueOnce({ ...failure, config: { headers: { Authorization: 'Bearer mf_segredo' } } })
    const err = await fetchAppCategories().catch(e => e)
    expect(err).toBeInstanceOf(MinhasFinancasError)
    expect(err.message).toContain(expected)
    expect(JSON.stringify({ ...err, message: err.message })).not.toContain('mf_segredo')
  })
})
