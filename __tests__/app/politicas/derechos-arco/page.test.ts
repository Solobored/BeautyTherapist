import { metadata } from '@/app/politicas/derechos-arco/page'

describe('data rights request page metadata', () => {
  it('uses the request page itself as canonical', () => {
    expect(metadata.alternates?.canonical).toMatch(/\/politicas\/derechos-arco$/)
  })
})
