// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import React from 'react'
import { AttendantNotificationControls } from '../AttendantNotificationControls'
import { attendantNotificationManager } from '@/lib/attendantNotifications'

describe('AttendantNotificationControls', () => {
  beforeEach(() => {
    localStorage.clear()
    attendantNotificationManager.resetSettings()
  })

  it('abre o dropdown com posicionamento sm:absolute (não oculto fora da tela no desktop)', () => {
    render(<AttendantNotificationControls eligibleServicesCount={2} />)

    fireEvent.click(screen.getByRole('button', { name: /Alertas Ativos/i }))

    const dialog = screen.getByRole('dialog', { name: /Configurações de Alertas/i })
    expect(dialog).toBeInTheDocument()
    expect(dialog.className).toContain('sm:absolute')
    expect(dialog.className).toContain('sm:top-full')
  })

  it('permite ajustar volume, tempo de exibição, posição, testar popup e restaurar padrões', () => {
    const onTestPopup = vi.fn()
    render(<AttendantNotificationControls eligibleServicesCount={1} onTestPopup={onTestPopup} />)

    fireEvent.click(screen.getByRole('button', { name: /Alertas Ativos/i }))

    // Ajusta volume para 90%
    const slider = screen.getByLabelText('Volume do Alerta')
    fireEvent.change(slider, { target: { value: '0.9' } })
    expect(screen.getByText('90%')).toBeInTheDocument()
    expect(attendantNotificationManager.getSettings().volume).toBe(0.9)

    // Seleciona duração Fixo (0) e posição Rodapé Direito
    fireEvent.click(screen.getByRole('button', { name: 'Fixo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rodapé Direito' }))
    expect(attendantNotificationManager.getSettings().toastDurationSeconds).toBe(0)
    expect(attendantNotificationManager.getSettings().toastPosition).toBe('bottom-right')

    // Dispara teste (som + popup + notificação desktop quando permitida)
    const desktopSpy = vi.spyOn(attendantNotificationManager, 'showDesktopNotification').mockResolvedValue(true)
    vi.spyOn(attendantNotificationManager, 'getNotificationPermission').mockReturnValue('granted')

    fireEvent.click(screen.getByRole('button', { name: /Testar/i }))
    expect(onTestPopup).toHaveBeenCalledTimes(1)
    expect(desktopSpy).toHaveBeenCalledTimes(1)

    // Restaura padrões
    fireEvent.click(screen.getByRole('button', { name: /Restaurar padrões/i }))
    const restored = attendantNotificationManager.getSettings()
    expect(restored.volume).toBe(0.7)
    expect(restored.toastDurationSeconds).toBe(6)
    expect(restored.toastPosition).toBe('top-right')
  })
})
