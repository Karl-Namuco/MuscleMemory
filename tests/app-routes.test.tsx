import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import OnboardingGate from '../src/app/OnboardingGate'

const mock = vi.hoisted(() => ({ completed: true, pending: false, cached: false }))
vi.mock('../src/services/auth/AuthProvider', () => ({
  useAuth: () => ({
    account: {
      profile: { onboardingCompleted: mock.completed },
      hasPendingWrites: mock.pending,
      fromCache: mock.cached,
    },
  }),
}))

function routes(path = '/onboarding') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/onboarding"
          element={
            <OnboardingGate>
              <h1>Account setup</h1>
            </OnboardingGate>
          }
        />
        <Route path="/today" element={<h1>Today</h1>} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  mock.completed = true
  mock.pending = false
  mock.cached = false
})

describe('completed account routing', () => {
  it('leaves setup when the completed profile is confirmed', () => {
    render(routes())
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Account setup' })).not.toBeInTheDocument()
  })
  it('preserves an intentional preference edit', () => {
    render(routes('/onboarding?edit=1'))
    expect(screen.getByRole('heading', { name: 'Account setup' })).toBeInTheDocument()
  })
  it('keeps incomplete setup available', () => {
    mock.completed = false
    render(routes())
    expect(screen.getByRole('heading', { name: 'Account setup' })).toBeInTheDocument()
  })
  it('keeps the save page mounted while its completion is waiting for confirmation', () => {
    mock.pending = true
    render(routes())
    expect(screen.getByRole('heading', { name: 'Account setup' })).toBeInTheDocument()
  })
  it('recovers a cached setup route when a completed server profile arrives', () => {
    mock.cached = true
    const view = render(routes())
    expect(screen.getByRole('heading', { name: 'Account setup' })).toBeInTheDocument()
    mock.cached = false
    view.rerender(routes())
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
  })
})
