import { test, expect, type Page } from '@playwright/test'
import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { demoBoard, eventId, roles } from '../src/demo'
import { areas } from '../src/model'
import assert from 'node:assert/strict'

assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:18588')
const db = getFirestore(initializeApp({ projectId: 'demo-crinkly-test' }))
const ref = db.doc('publicCompetitions/' + eventId)
test.afterAll(async () => {
  await db.terminate()
})
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(9000)
})
async function fits(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    page.url(),
  ).toBeTruthy()
  await expect(page.locator('select')).toHaveCount(0)
}
test('submits a single practice entry online', async ({ page }) => {
  const application = db.doc('events/practice/applications/demo-player')
  await application.delete()
  await db
    .doc('registrationWindows/practice')
    .update({ publicOpen: new Date(0), close: new Date('2099-01-01') })
  await page.goto('/player/register')
  await page.getByRole('button', { name: /^player$/i }).click()
  await page.getByRole('checkbox', { name: /Q2/ }).check()
  await page.getByRole('checkbox', { name: /Friday/ }).check()
  await page.getByRole('button', { name: 'Submit practice entry' }).click()
  await expect(page.getByText('Application received')).toBeVisible()
  expect((await application.get()).data()?.available).toEqual(['Q2'])
})

test('public routes and filters', async ({ page }, info) => {
  for (const path of ['/', '/bracket', '/rules', '/matches/Q1', '/schedule']) {
    await page.goto(path)
    await expect(page.locator('main h1, main h2').first()).toBeVisible()
    await fits(page)
    if (info.project.name === 'chromium')
      await page.screenshot({
        path: info.outputPath((path.replaceAll('/', '-') || 'home') + '.png'),
      })
  }
  await page.getByRole('button', { name: /Monday 8/ }).click()
  await expect(page.locator('.mp-fixture')).toHaveCount(2)
  await page.locator('.mp-fixture').first().click()
  await expect(page.getByRole('heading', { name: 'Match Q1' })).toBeVisible()
  await page.getByRole('link', { name: /View bracket/ }).click()
  await expect(page.locator('.bout')).toHaveCount(15)
  await page.getByRole('button', { name: 'Friday', exact: true }).click()
  await expect(page.locator('.bout')).toHaveCount(7)
  await page.getByRole('button', { name: 'Final', exact: true }).click()
  await expect(page.locator('.bout').last()).toBeInViewport()
})

for (const role of roles)
  test(role + ' workspace routes and isolation', async ({ page }, info) => {
    await page.goto('/account')
    await page
      .getByRole('button', { name: new RegExp('^' + role + '$', 'i') })
      .click()
    await expect(page.locator('.ws-brief')).toBeVisible()
    for (const [path] of areas[role]) {
      if (path !== '/' + role)
        await page
          .locator('main a[href="' + path + '"]')
          .first()
          .click()
      await expect(page).toHaveURL(new RegExp(path + '$'))
      await expect(page.locator('.workspace')).toBeVisible()
      await fits(page)
      if (info.project.name === 'chromium')
        await page.screenshot({
          path: info.outputPath(path.replaceAll('/', '-') + '.png'),
        })
    }
    await page.goto(role === 'staff' ? '/organiser' : '/staff')
    await expect(page.getByRole('alert')).toContainText('different role')
    await expect(page.locator('.workspace')).toHaveCount(0)
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect(
      page.getByRole('heading', { name: 'Demo accounts' }),
    ).toBeVisible()
  })

test('two real-time sessions see provisional and approved updates', async ({
  page,
  browser,
}, info) => {
  const tv = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  try {
    await page.goto('/')
    await tv.goto('http://127.0.0.1:5183/tv')
    for (const p of [page, tv])
      await expect(p.locator('.liveScore b').last()).toHaveText('1')
    if (info.project.name === 'chromium') {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.screenshot({
        path: info.outputPath('home.png'),
        fullPage: true,
      })
      await tv.screenshot({ path: info.outputPath('tv.png'), fullPage: true })
    }
    await ref.set({
      ...demoBoard,
      matches: demoBoard.matches.map((m) =>
        m.id === 'QF1' ? { ...m, y: 2 } : m,
      ),
    })
    for (const p of [page, tv])
      await expect(p.locator('.liveScore b').last()).toHaveText('2')
    await ref.set({
      ...demoBoard,
      matches: demoBoard.matches.map((m) =>
        m.id === 'QF1' ? { ...m, x: 3, status: 'Approved' } : m,
      ),
    })
    for (const p of [page, tv]) {
      await expect(p.locator('.liveScore')).toHaveCount(0)
      await expect(p.locator('.bout').first()).toContainText('FT')
    }
  } finally {
    await ref.set(demoBoard)
    await tv.close()
  }
})

async function choose(page: Page, field: string, option: RegExp) {
  const trigger = page.getByRole('combobox', { name: field, exact: true })
  await trigger.click()
  const menu = page.getByRole('listbox')
  await expect(menu).toBeVisible()
  const rect = await menu.boundingBox()
  expect(rect!.x).toBeGreaterThanOrEqual(0)
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(
    page.viewportSize()!.width + 1,
  )
  await page.getByRole('option', { name: option }).click()
  await expect(menu).toBeHidden()
}
test('staff records a draft and handles attendance and incidents', async ({
  page,
}) => {
  await page.goto('/staff')
  await page.getByRole('button', { name: 'Staff', exact: true }).click()
  await page.locator('main a[href="/staff/scoring"]').click()
  await choose(page, 'Fixture', /^QF2 /)
  await choose(page, 'Frame winner', /Jamie/)
  await choose(page, 'Frame type', /Abnormal/)
  await expect(page.getByText('Add draft frame')).toBeDisabled()
  await choose(page, 'Reason', /Concession/)
  await page.getByText('Add draft frame').click()
  await expect(page.getByText('Undo last frame')).toBeVisible()
  await fits(page)
  await page.getByText('Undo last frame').click()
  await page.locator('.areaNav a[href="/staff/attendance"]').click()
  await choose(page, 'Fixture', /^QF2 /)
  await choose(page, 'Jamie L.', /Present/)
  await choose(page, 'Zoe C.', /Absent/)
  await expect(page.getByText('Jamie L. advances 0–0')).toBeVisible()
  await page.locator('.areaNav a[href="/staff/incidents"]').click()
  await choose(page, 'Fixture', /^QF2 /)
  await choose(page, 'Incident type', /Tied clocks/)
  await choose(page, 'Lag outcome', /Still unresolved/)
  await expect(page.getByText('Suspend for organiser review')).toBeVisible()
})
test('organiser works through a practice draw, payment and review', async ({
  page,
}) => {
  await page.goto('/organiser/draw')
  await page.getByRole('button', { name: 'Organiser', exact: true }).click()
  await page.getByRole('button', { name: 'Run sample allocation' }).click()
  await expect(
    page.getByText('Complete sample draw', { exact: true }),
  ).toBeVisible()
  await choose(page, 'Example offer time', /Sunday/)
  await fits(page)
  await page.locator('.areaNav a[href="/organiser/payments"]').click()
  await choose(page, 'Fee scenario', /disputed/)
  await expect(
    page.getByText('Manual review required', { exact: true }),
  ).toBeVisible()
  await page.locator('.areaNav a[href="/organiser/review"]').click()
  await choose(page, 'Decision type', /Double absence/)
  await page.getByRole('checkbox').first().check()
  await expect(page.getByText('1 of 3 checks marked')).toBeVisible()
  await page.locator('.areaNav a[href="/organiser/audit"]').click()
  await choose(page, 'Independent read', /Discrepancy/)
  await fits(page)
  await page.locator('.areaNav a[href="/organiser/ratings"]').click()
  await choose(page, 'Balls remaining', /Abnormal frame/)
  await page.getByRole('button', { name: 'Replay sample frame' }).click()
  await expect(page.getByText('Abnormal · 0.00 movement')).toBeVisible()
  await fits(page)
})
test('bracket fits four connected rounds or pages through one at a time', async ({
  page,
}) => {
  await page.goto('/bracket')
  await expect(page.locator('.bout')).toHaveCount(15)
  for (const width of [320, 700, 780, 990, 1024, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    const tree = page.locator('.treeScroll [data-slot=scroll-area-viewport]')
    const final = page.getByRole('button', { name: 'Final', exact: true })
    if (await final.isVisible()) {
      await final.click()
      await expect(
        page.getByRole('button', { name: 'Next round' }),
      ).toBeDisabled()
      await expect(page.locator('.bout:visible')).toHaveCount(1)
    } else {
      await expect(page.locator('.bout:visible')).toHaveCount(15)
      expect(
        await tree.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBeTruthy()
    }
    await expect(page.locator('.bout').last()).toBeInViewport()
    await fits(page)
  }
})
test('sticky header and isolated scroll regions across viewport sizes', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.liveScore')).toBeVisible()
  for (const width of [
    320, 390, 600, 768, 820, 900, 1024, 1152, 1280, 1600, 1920,
  ]) {
    await page.setViewportSize({ width, height: 700 })
    if (width > 820) {
      const brand = await page.locator('.brand').boundingBox()
      const header = await page.locator('.topLine').boundingBox()
      expect(brand!.height).toBe(header!.height)
      expect(brand!.x).toBe(0)
      expect(brand!.width).toBe(header!.x - 1)
    }
    await fits(page)
    await page.evaluate(() => window.scrollTo(0, 500))
    expect((await page.locator('.topLine').boundingBox())?.y).toBe(0)
    await page.evaluate(() => window.scrollTo(0, 0))
  }
  await page.goto('/schedule')
  await choose(page, 'Filter matches by round', /^Quarter-final$/)
  await expect(page.locator('.mp-fixture')).toHaveCount(4)
})

test('offline tournament controls cannot queue a commit', async ({
  page,
  context,
}) => {
  await page.goto('/organiser/tournament')
  await page.getByRole('button', { name: 'Organiser', exact: true }).click()
  const start = page.getByRole('button', { name: 'Open registration' })
  await expect(start).toBeEnabled()
  const ref = db.doc('internal/season')
  const revision = (await ref.get()).data()?.revision
  try {
    await context.setOffline(true)
    await expect(start).toBeDisabled()
    await expect(page.getByText('Offline · Changes are disabled')).toBeVisible()
  } finally {
    await context.setOffline(false)
  }
  await expect(start).toBeEnabled()
  expect((await ref.get()).data()?.revision).toEqual(revision)
})

test('account verification, profile and role management', async ({
  page,
  browser,
}, info) => {
  const email = 'new-' + info.project.name + '@example.test'
  await page.goto('/account')
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill('emulator-only-12345')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByText('I verified my email')).toBeVisible()
  await expect
    .poll(async () => {
      const res = await page.request.get(
        'http://127.0.0.1:19098/emulator/v1/projects/demo-crinkly-test/oobCodes',
      )
      return (await res.json()).oobCodes.some(
        (it: { email: string }) => it.email === email,
      )
    })
    .toBe(true)
  const codes = await (
    await page.request.get(
      'http://127.0.0.1:19098/emulator/v1/projects/demo-crinkly-test/oobCodes',
    )
  ).json()
  const link = codes.oobCodes.find((c: { email: string }) => c.email === email)
  const reply = await page.request.post(
    'http://127.0.0.1:19098/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-key',
    { data: { oobCode: link.oobCode } },
  )
  expect(reply.ok()).toBeTruthy()
  await page.getByText('I verified my email').click()
  await page.getByLabel('Display name').fill('Test User')
  await page.getByText('Save profile').click()
  await expect(page.getByText('Profile saved.')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Display name')).toHaveValue('Test User')
  await expect(page.locator('.areaNav')).toHaveCount(0)
  const op = await browser.newPage()
  try {
    await op.goto('http://127.0.0.1:5183/organiser/users')
    await op.getByRole('button', { name: 'Organiser', exact: true }).click()
    const row = op.locator('.memberRow').filter({ hasText: email })
    await choose(op, 'Role for ' + email, /Staff/)
    await row.getByText('Save role').click()
    await expect(op.getByText(/Changes verified/)).toBeVisible()
    await page.goto('/staff/table')
    await expect(
      page.getByText('The match desk opens', { exact: false }),
    ).toBeVisible()
  } finally {
    await op.close()
  }
})
test('operator opens tournament, publishes, checks in and approves a result', async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== 'webkit',
    'last project owns the isolated event',
  )
  await page.goto('/organiser/tournament')
  await page.getByRole('button', { name: 'Organiser', exact: true }).click()
  for (const label of [
    'Open registration',
    'Fill with sample players',
    'Close entries and prepare draw',
    'Approve and publish draw',
    'Confirm sample players',
    'Lock draw and begin play',
  ]) {
    await page.getByRole('button', { name: label }).click()
  }
  for (let i = 0; i < 2; i++) {
    await page.getByText('Record R100 cash').first().click()
    await page
      .getByRole('button', { name: 'Check in', exact: true })
      .first()
      .click()
  }
  for (let i = 0; i < 3; i++) {
    await expect(
      page.getByRole('heading', { name: 'Frame ' + (i + 1) }),
    ).toBeVisible()
    await choose(page, 'Balls remaining', /^2$/)
    await page
      .getByRole('button', { name: / wins$/ })
      .first()
      .click()
  }
  await page.getByText('Approve result').click()
  await expect(page.getByText('Q2 · Monday 18:30')).toBeVisible()
  await page.goto('/matches/Q1')
  await expect(
    page.getByText('Approved', { exact: true }).first(),
  ).toBeVisible()
})

test('passkey round-trip on localhost with a virtual authenticator', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium', 'Chromium virtual authenticator')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await page.goto('http://localhost:5183/account')
  await page.getByRole('button', { name: 'Player', exact: true }).click()
  await expect(page.locator('.ws-brief')).toBeVisible()
  await page.goto('http://localhost:5183/account')
  await page.getByText('Add a passkey').click()
  await expect(page.getByText('Passkey added.')).toBeVisible()
  await page.getByText('Sign out of this device').click()
  await page.getByText('Sign in with a passkey').click()
  await expect(page.getByLabel('Display name')).toBeVisible()
  await cdp.detach()
})
test('first organiser requires a verified account and a one-use code', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'webkit', 'end of isolated suite')
  const { createHash, randomUUID } = await import('node:crypto')
  const { getAuth } = await import('firebase-admin/auth')
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:19098')
  await getAuth().createUser({
    email: 'new-owner@example.test',
    password: 'emulator-only-12345',
    emailVerified: true,
  })
  const code = randomUUID()
  const secret = db.doc('internal/setup')
  await secret.create({
    digest: createHash('sha256').update(code).digest('hex'),
  })
  await db
    .doc('publicCompetitions/installation')
    .update({ ready: false, demo: false })
  await page.goto('/')
  await expect(page.getByText('Set up Crinkly')).toBeVisible()
  await page.getByText('Back to sign in').click()
  await page.getByLabel('Email address').fill('new-owner@example.test')
  await page.getByLabel('Password', { exact: true }).fill('emulator-only-12345')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Setup code').fill('wrong')
  await page.getByText('Complete setup').click()
  await expect(page.getByText('Check the one-time setup code.')).toBeVisible()
  await page.getByLabel('Setup code').fill(code)
  await page.getByText('Complete setup').click()
  await expect(page).toHaveURL(/organiser\/tournament/)
  expect((await secret.get()).exists).toBe(false)
})
