(() => {
  const state = {
    user: null,
    services: { free: [], paid: [] },
    notes: [],
    view: 'home'
  }

  const root = document.getElementById('app-root')
  if (!root) {
    console.error('Не е открит root елементът.')
    return
  }

  const escapeHtml = (value = '') =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')

  const formatDate = (iso) => {
    try {
      const date = new Date(iso)
      return new Intl.DateTimeFormat('bg-BG', {
        dateStyle: 'medium',
        timeStyle: 'short'
      }).format(date)
    } catch (error) {
      return iso
    }
  }

  const showToast = (message, type = 'info') => {
    const toast = document.createElement('div')
    toast.className = `toast toast-${type}`
    toast.textContent = message
    document.body.appendChild(toast)
    requestAnimationFrame(() => toast.classList.add('visible'))
    setTimeout(() => {
      toast.classList.remove('visible')
      setTimeout(() => toast.remove(), 300)
    }, 3200)
  }

  const closeModal = (modal) => {
    modal.classList.remove('open')
    setTimeout(() => modal.remove(), 200)
  }

  const allServices = () => [...state.services.free, ...state.services.paid]
  const getServiceById = (id) => allServices().find((service) => service.id === id)

  const apiFetch = async (path, options = {}) => {
    const config = {
      credentials: 'include',
      headers: {},
      ...options
    }

    if (config.body && !(config.body instanceof FormData)) {
      config.headers['Content-Type'] = 'application/json'
      config.body = typeof config.body === 'string' ? config.body : JSON.stringify(config.body)
    }

    const response = await fetch(path, config)
    const contentType = response.headers.get('content-type') || ''
    const isJson = contentType.includes('application/json')
    const data = isJson ? await response.json() : await response.text()

    if (!response.ok) {
      const message = isJson && data?.message ? data.message : 'Възникна грешка.'
      const error = new Error(message)
      error.status = response.status
      error.data = isJson ? data : null
      throw error
    }

    return data
  }

  const loadServices = async () => {
    const data = await apiFetch('/api/services')
    state.services = {
      free: data.services?.free ?? [],
      paid: data.services?.paid ?? []
    }
    if (state.user) {
      state.user.credits = data.credits
      state.user.role = data.role
    }
  }

  const loadNotes = async () => {
    const data = await apiFetch('/api/notes')
    state.notes = data.notes ?? []
  }

  const checkSession = async () => {
    try {
      const data = await apiFetch('/api/me')
      if (data.authenticated && data.user) {
        state.user = data.user
        await loadServices()
        await loadNotes()
      } else {
        state.user = null
      }
    } catch (error) {
      console.error('Грешка при проверка на сесията', error)
      state.user = null
    }
  }

  const handleLogin = async (form) => {
    const errorBox = form.querySelector('[data-error]')
    errorBox.textContent = ''
    const formData = new FormData(form)
    const username = formData.get('username')?.toString().trim() ?? ''
    const password = formData.get('password')?.toString() ?? ''

    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: { username, password }
      })
      state.user = data.user
      state.view = 'home'
      await loadServices()
      await loadNotes()
      render()
      showToast(data.message || 'Успешен вход.', 'success')
    } catch (error) {
      errorBox.textContent = error.message || 'Невалидни данни за вход.'
    }
  }

  const handleRegister = async (form) => {
    const errorBox = form.querySelector('[data-error]')
    errorBox.textContent = ''
    const formData = new FormData(form)
    const username = formData.get('username')?.toString().trim() ?? ''
    const password = formData.get('password')?.toString() ?? ''

    try {
      const data = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: { username, password }
      })
      state.user = data.user
      state.view = 'home'
      await loadServices()
      await loadNotes()
      render()
      showToast(data.message || 'Регистрацията е успешна.', 'success')
    } catch (error) {
      errorBox.textContent = error.message || 'Възникна грешка при регистрация.'
    }
  }

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' })
      state.user = null
      state.services = { free: [], paid: [] }
      state.notes = []
      state.view = 'home'
      render()
      showToast('Излязохте успешно.', 'info')
    } catch (error) {
      showToast(error.message || 'Грешка при изход.', 'error')
    }
  }

  const handleServiceSelection = (serviceId) => {
    const service = getServiceById(serviceId)
    if (!service) {
      showToast('Услугата не е намерена.', 'error')
      return
    }
    openNoteModal(service)
  }

  const handleCreateService = async (form) => {
    const errorBox = form.querySelector('[data-error]')
    errorBox.textContent = ''
    const formData = new FormData(form)
    const name = formData.get('name')?.toString().trim() ?? ''
    const description = formData.get('description')?.toString().trim() ?? ''
    const type = formData.get('type')?.toString() === 'paid' ? 'paid' : 'free'
    const priceValue = formData.get('price')?.toString() ?? '0'
    const price = type === 'paid' ? Number(priceValue) : 0

    try {
      await apiFetch('/api/admin/services', {
        method: 'POST',
        body: { name, description, type, price }
      })
      form.reset()
      const priceRow = form.querySelector('[data-price-row]')
      const priceInput = form.querySelector('input[name="price"]')
      if (priceRow && priceInput) {
        priceRow.classList.add('is-disabled')
        priceInput.disabled = true
        priceInput.value = '0'
      }
      await loadServices()
      render()
      showToast('Услугата е добавена.', 'success')
    } catch (error) {
      errorBox.textContent = error.message || 'Грешка при добавяне на услуга.'
    }
  }

  const handleDeleteService = async (serviceId) => {
    if (!confirm('Сигурни ли сте, че искате да изтриете тази услуга?')) {
      return
    }
    try {
      await apiFetch(`/api/admin/services/${serviceId}`, { method: 'DELETE' })
      await loadServices()
      render()
      showToast('Услугата е изтрита.', 'info')
    } catch (error) {
      showToast(error.message || 'Грешка при изтриване на услуга.', 'error')
    }
  }

  const handleTopUp = async (amount) => {
    try {
      const data = await apiFetch('/api/wallet/topup', {
        method: 'POST',
        body: { amount }
      })
      if (state.user) {
        state.user.credits = data.credits
      }
      render()
      showToast('Кредитите са добавени успешно.', 'success')
    } catch (error) {
      showToast(error.message || 'Грешка при добавяне на кредити.', 'error')
    }
  }

  const openTopUpModal = () => {
    const modal = document.createElement('div')
    modal.className = 'modal-backdrop'
    modal.innerHTML = `
      <div class="modal">
        <h2>Купи кредити</h2>
        <form class="stack" data-modal-form="topup">
          <label class="stack">
            <span>Брой кредити</span>
            <input type="number" name="amount" min="1" placeholder="Въведете брой" required />
          </label>
          <div class="modal-actions">
            <button type="button" class="btn-secondary" data-action="cancel-modal">Откажи</button>
            <button type="submit" class="btn-primary">Добави</button>
          </div>
          <p class="form-error" data-error></p>
        </form>
      </div>
    `
    document.body.appendChild(modal)
    requestAnimationFrame(() => modal.classList.add('open'))

    const form = modal.querySelector('[data-modal-form="topup"]')
    const errorBox = form.querySelector('[data-error]')

    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      errorBox.textContent = ''
      const formData = new FormData(form)
      const amount = Number(formData.get('amount'))
      if (!Number.isFinite(amount) || amount <= 0) {
        errorBox.textContent = 'Въведете валиден брой кредити.'
        return
      }
      await handleTopUp(amount)
      closeModal(modal)
    })

    modal.addEventListener('click', (event) => {
      if (
        event.target instanceof HTMLElement &&
        (event.target.dataset.action === 'cancel-modal' || event.target === modal)
      ) {
        closeModal(modal)
      }
    })
  }

  const openNoteModal = (service) => {
    const modal = document.createElement('div')
    modal.className = 'modal-backdrop'
    modal.innerHTML = `
      <div class="modal">
        <h2>${escapeHtml(service.name)}</h2>
        <p class="modal-subtitle">
          ${
            service.type === 'paid'
              ? `Платена услуга • Цена: ${service.price} кредита`
              : 'Безплатна услуга'
          }
        </p>
        <form class="stack" data-modal-form="note">
          <label class="stack">
            <span>Бележки</span>
            <textarea name="content" rows="6" placeholder="Въведете вашите бележки" required></textarea>
          </label>
          <div class="modal-actions">
            <button type="button" class="btn-secondary" data-action="cancel-modal">Откажи</button>
            <button type="submit" class="btn-primary">Запази</button>
          </div>
          <p class="form-error" data-error></p>
        </form>
      </div>
    `
    document.body.appendChild(modal)
    requestAnimationFrame(() => modal.classList.add('open'))

    const form = modal.querySelector('[data-modal-form="note"]')
    const errorBox = form.querySelector('[data-error]')

    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      errorBox.textContent = ''
      const formData = new FormData(form)
      const content = formData.get('content')?.toString().trim() ?? ''
      if (!content) {
        errorBox.textContent = 'Бележката не може да бъде празна.'
        return
      }
      try {
        const result = await apiFetch('/api/notes', {
          method: 'POST',
          body: { serviceId: service.id, content }
        })
        if (state.user) {
          state.user.credits = result.credits
        }
        await loadNotes()
        render()
        showToast(result.message || 'Бележката е записана.', 'success')
        closeModal(modal)
      } catch (error) {
        errorBox.textContent = error.message || 'Грешка при запис.'
      }
    })

    modal.addEventListener('click', (event) => {
      if (
        event.target instanceof HTMLElement &&
        (event.target.dataset.action === 'cancel-modal' || event.target === modal)
      ) {
        closeModal(modal)
      }
    })
  }

  const openServiceModal = (service) => {
    const isEdit = Boolean(service)
    const modal = document.createElement('div')
    modal.className = 'modal-backdrop'
    modal.innerHTML = `
      <div class="modal">
        <h2>${isEdit ? 'Редакция на услуга' : 'Нова услуга'}</h2>
        <form class="stack" data-modal-form="service">
          <label class="stack">
            <span>Име</span>
            <input name="name" type="text" value="${escapeHtml(service?.name ?? '')}" required />
          </label>
          <label class="stack">
            <span>Описание</span>
            <textarea name="description" rows="3">${escapeHtml(service?.description ?? '')}</textarea>
          </label>
          <label class="stack">
            <span>Тип услуга</span>
            <select name="type">
              <option value="free" ${service?.type === 'free' ? 'selected' : ''}>Безплатна</option>
              <option value="paid" ${service?.type === 'paid' ? 'selected' : ''}>Платена</option>
            </select>
          </label>
          <label class="stack${service?.type === 'paid' ? '' : ' is-disabled'}" data-price-row>
            <span>Цена (кредити)</span>
            <input name="price" type="number" min="1" value="${service?.price ?? 1}" ${
              service?.type === 'paid' ? '' : 'disabled'
            } />
          </label>
          <div class="modal-actions">
            <button type="button" class="btn-secondary" data-action="cancel-modal">Откажи</button>
            <button type="submit" class="btn-primary">${isEdit ? 'Запази' : 'Създай'}</button>
          </div>
          <p class="form-error" data-error></p>
        </form>
      </div>
    `
    document.body.appendChild(modal)
    requestAnimationFrame(() => modal.classList.add('open'))

    const form = modal.querySelector('[data-modal-form="service"]')
    const typeSelect = form.querySelector('select[name="type"]')
    const priceInput = form.querySelector('input[name="price"]')
    const priceRow = form.querySelector('[data-price-row]')
    const errorBox = form.querySelector('[data-error]')

    const updatePriceState = () => {
      if (typeSelect.value === 'paid') {
        priceInput.disabled = false
        if (!priceInput.value || Number(priceInput.value) < 1) {
          priceInput.value = '1'
        }
        priceRow.classList.remove('is-disabled')
      } else {
        priceInput.disabled = true
        priceInput.value = '0'
        priceRow.classList.add('is-disabled')
      }
    }

    updatePriceState()

    typeSelect.addEventListener('change', updatePriceState)

    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      errorBox.textContent = ''
      const formData = new FormData(form)
      const name = formData.get('name')?.toString().trim() ?? ''
      const descriptionValue = formData.get('description')?.toString().trim() ?? ''
      const description = descriptionValue || null
      const type = formData.get('type')?.toString() === 'paid' ? 'paid' : 'free'
      const priceValue = formData.get('price')?.toString() ?? '0'
      const price = type === 'paid' ? Number(priceValue) : 0

      if (!name) {
        errorBox.textContent = 'Името е задължително.'
        return
      }

      if (type === 'paid' && (!Number.isFinite(price) || price < 1)) {
        errorBox.textContent = 'Цената трябва да бъде положително число.'
        return
      }

      const payload = { name, description, type, price }

      try {
        if (isEdit) {
          await apiFetch(`/api/admin/services/${service.id}`, { method: 'PUT', body: payload })
          showToast('Услугата е обновена успешно.', 'success')
        } else {
          await apiFetch('/api/admin/services', { method: 'POST', body: payload })
          showToast('Услугата е създадена успешно.', 'success')
        }
        await loadServices()
        render()
        closeModal(modal)
      } catch (error) {
        errorBox.textContent = error.message || (isEdit ? 'Грешка при обновяване на услуга.' : 'Грешка при създаване на услуга.')
      }
    })

    modal.addEventListener('click', (event) => {
      if (
        event.target instanceof HTMLElement &&
        (event.target.dataset.action === 'cancel-modal' || event.target === modal)
      ) {
        closeModal(modal)
      }
    })
  }

  const renderGuestView = () => `
    <div class="page">
      <header class="page-header">
        <h1 class="page-title">Без-Депресия</h1>
        <p class="page-subtitle">Онлайн пространство за подкрепа, достъпно директно във вашия iframe.</p>
      </header>
      <div class="auth-grid">
        <section class="card">
          <h2>Вход</h2>
          <form id="login-form" class="stack">
            <label class="stack">
              <span>Потребител</span>
              <input type="text" name="username" placeholder="Въведете потребителско име" required />
            </label>
            <label class="stack">
              <span>Парола</span>
              <input type="password" name="password" placeholder="Вашата парола" required />
            </label>
            <button type="submit" class="btn-primary">Вход</button>
            <p class="form-error" data-error></p>
          </form>
        </section>
        <section class="card">
          <h2>Регистрация</h2>
          <form id="register-form" class="stack">
            <label class="stack">
              <span>Потребител</span>
              <input type="text" name="username" placeholder="Изберете потребителско име" required />
            </label>
            <label class="stack">
              <span>Парола</span>
              <input type="password" name="password" placeholder="Минимум 6 символа" required />
            </label>
            <button type="submit" class="btn-secondary">Регистрация</button>
            <p class="form-error" data-error></p>
          </form>
        </section>
      </div>
    </div>
  `

  const renderServiceCard = (service) => `
    <article class="service-card">
      <h3>${escapeHtml(service.name)}</h3>
      <p class="service-description">${escapeHtml(service.description ?? 'Без описание')}</p>
      <div class="service-meta">
        ${
          service.type === 'paid'
            ? `<span class="badge badge-paid">${service.price} кредита</span>`
            : '<span class="badge badge-free">Безплатно</span>'
        }
        <button class="btn-outline" data-action="select-service" data-service-id="${service.id}">
          Използвай
        </button>
      </div>
    </article>
  `

  const renderUserHome = () => `
    <section class="card">
      <header class="section-header">
        <h2>Налични услуги</h2>
      </header>
      <div class="services-grid">
        <div>
          <h3>Безплатни услуги</h3>
          ${
            state.services.free.length
              ? state.services.free.map(renderServiceCard).join('')
              : '<p class="muted">Няма добавени безплатни услуги.</p>'
          }
        </div>
        <div>
          <h3>Платени услуги</h3>
          ${
            state.services.paid.length
              ? state.services.paid.map(renderServiceCard).join('')
              : '<p class="muted">Няма добавени платени услуги.</p>'
          }
        </div>
      </div>
    </section>
  `

  const renderAdminPanel = () => {
    if (!state.user || state.user.role !== 'admin') {
      return ''
    }

    const renderAdminService = (service) => `
      <tr>
        <td>${escapeHtml(service.name)}</td>
        <td>${service.type === 'paid' ? 'Платена' : 'Безплатна'}</td>
        <td>${service.type === 'paid' ? service.price : '-'}</td>
        <td class="actions">
          <button class="btn-link" data-action="edit-service" data-service-id="${service.id}">Редакция</button>
          <button class="btn-link danger" data-action="delete-service" data-service-id="${service.id}">Изтриване</button>
        </td>
      </tr>
    `

    return `
      <section class="card">
        <header class="section-header">
          <h2>Админ панел</h2>
          <p class="muted">Управлявайте услугите, които се показват на потребителите.</p>
        </header>
        <div class="admin-grid">
          <form id="create-service-form" class="stack">
            <h3>Нова услуга</h3>
            <label class="stack">
              <span>Име</span>
              <input name="name" type="text" required />
            </label>
            <label class="stack">
              <span>Описание</span>
              <textarea name="description" rows="3"></textarea>
            </label>
            <label class="stack">
              <span>Тип</span>
              <select name="type">
                <option value="free">Безплатна</option>
                <option value="paid">Платена</option>
              </select>
            </label>
            <label class="stack is-disabled" data-price-row>
              <span>Цена (кредити)</span>
              <input name="price" type="number" min="1" value="1" disabled />
            </label>
            <button type="submit" class="btn-primary">Създай</button>
            <p class="form-error" data-error></p>
          </form>
          <div class="admin-table-wrapper">
            <table class="admin-table">
              <thead>
                <tr>
                  <th>Име</th>
                  <th>Тип</th>
                  <th>Цена</th>
                  <th>Действия</th>
                </tr>
              </thead>
              <tbody>
                ${
                  allServices().length
                    ? allServices().map(renderAdminService).join('')
                    : '<tr><td colspan="4" class="muted">Няма налични услуги.</td></tr>'
                }
              </tbody>
            </table>
          </div>
        </div>
      </section>
    `
  }

  const renderNotesView = () => `
    <section class="card">
      <header class="section-header">
        <h2>Вашите бележки</h2>
      </header>
      <div class="notes-list">
        ${
          state.notes.length
            ? state.notes
                .map(
                  (note) => `
                    <article class="note-card">
                      <header>
                        <h3>${escapeHtml(note.serviceName ?? 'Бележка')}</h3>
                        <span class="note-date">${formatDate(note.createdAt)}</span>
                      </header>
                      <p class="note-meta">${
                        note.serviceType === 'paid'
                          ? 'Платена услуга'
                          : note.serviceType === 'free'
                            ? 'Безплатна услуга'
                            : ''
                      }</p>
                      <div class="note-text">${escapeHtml(note.content)}</div>
                    </article>
                  `
                )
                .join('')
            : '<p class="muted">Все още нямате записани бележки.</p>'
        }
      </div>
    </section>
  `

  const renderAppView = () => {
    const userInfo = `
      <div class="user-info">
        <span class="user-name">${escapeHtml(state.user.username)}</span>
        <span class="user-role">${state.user.role === 'admin' ? 'Администратор' : 'Потребител'}</span>
        <span class="user-credits">${state.user.credits} кредита</span>
      </div>
    `

    const mainContent = state.view === 'notes' ? renderNotesView() : `${renderUserHome()}${renderAdminPanel()}`

    return `
      <div class="page">
        <header class="app-header">
          <div>
            <h1 class="page-title">Без-Депресия</h1>
            <p class="page-subtitle">Вашето място за баланс и подкрепа.</p>
          </div>
          ${userInfo}
        </header>
        <nav class="app-nav">
          <button data-action="nav" data-view="home" class="${state.view === 'home' ? 'active' : ''}">Начало</button>
          <button data-action="nav" data-view="notes" class="${state.view === 'notes' ? 'active' : ''}">Бележки</button>
          <button data-action="buy" class="btn-ghost">Купи кредити</button>
          <button data-action="logout" class="btn-ghost">Изход</button>
        </nav>
        <main>
          ${mainContent}
        </main>
      </div>
    `
  }

  const render = () => {
    if (!state.user) {
      root.innerHTML = renderGuestView()
    } else {
      root.innerHTML = renderAppView()
    }
  }

  root.addEventListener('submit', async (event) => {
    if (!(event.target instanceof HTMLFormElement)) {
      return
    }
    const form = event.target

    if (form.id === 'login-form') {
      event.preventDefault()
      await handleLogin(form)
    }

    if (form.id === 'register-form') {
      event.preventDefault()
      await handleRegister(form)
    }

    if (form.id === 'create-service-form') {
      event.preventDefault()
      await handleCreateService(form)
    }
  })

  root.addEventListener('change', (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null
    if (!target) return
    if (target instanceof HTMLSelectElement && target.name === 'type') {
      const form = target.closest('form')
      if (form?.id === 'create-service-form') {
        const priceRow = form.querySelector('[data-price-row]')
        const priceInput = form.querySelector('input[name="price"]')
        if (!(priceRow && priceInput)) return
        if (target.value === 'paid') {
          priceRow.classList.remove('is-disabled')
          priceInput.disabled = false
          if (!priceInput.value || Number(priceInput.value) < 1) {
            priceInput.value = '1'
          }
        } else {
          priceRow.classList.add('is-disabled')
          priceInput.disabled = true
          priceInput.value = '0'
        }
      }
    }
  })

  root.addEventListener('click', async (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null
    if (!target) return

    if (target.dataset.action === 'nav') {
      const view = target.dataset.view ?? 'home'
      state.view = view
      if (view === 'notes') {
        try {
          await loadNotes()
        } catch (error) {
          showToast(error.message || 'Грешка при зареждане на бележки.', 'error')
        }
      } else if (view === 'home') {
        try {
          await loadServices()
        } catch (error) {
          showToast(error.message || 'Грешка при зареждане на услуги.', 'error')
        }
      }
      render()
      return
    }

    if (target.dataset.action === 'buy') {
      openTopUpModal()
      return
    }

    if (target.dataset.action === 'logout') {
      await handleLogout()
      return
    }

    if (target.dataset.action === 'select-service') {
      const serviceId = Number(target.dataset.serviceId)
      if (!Number.isNaN(serviceId)) {
        handleServiceSelection(serviceId)
      }
      return
    }

    if (target.dataset.action === 'edit-service') {
      const serviceId = Number(target.dataset.serviceId)
      const service = getServiceById(serviceId)
      if (service) {
        openServiceModal(service)
      }
      return
    }

    if (target.dataset.action === 'delete-service') {
      const serviceId = Number(target.dataset.serviceId)
      if (!Number.isNaN(serviceId)) {
        await handleDeleteService(serviceId)
      }
      return
    }
  })

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop').forEach((modal) => closeModal(modal))
    }
  })

  const init = async () => {
    await checkSession()
    render()
  }

  init()
})()
