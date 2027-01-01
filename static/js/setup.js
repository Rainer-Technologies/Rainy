/**
 * Rainy Music Player - Login
 * Handles user authentication (the first-run setup is in js/setup/wizard.js)
 */
import { Logger } from "./helper/logger.js";
import { t } from "./i18n/index.js";

export function initLogin() {
    const loginForm = document.getElementById('login-form');
    const loginError = document.getElementById('login-error');
    const loginSubmit = document.getElementById('login-submit');

    if (!loginForm) return;

    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        // Get form values
        const email = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;

        // Validate
        if (!email || !password) {
            showError(loginError, t('Email and password are required'));
            return;
        }

        // Disable button
        loginSubmit.disabled = true;
        loginSubmit.innerHTML = `<span>${t('Signing in...')}</span>`;

        try {
            const response = await fetch('/api/auth/login', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({ email, password })
            });

            const data = await response.json();

            if (data.success) {
                // Reload to show main app
                window.location.reload();
            } else {
                showError(loginError, t(data.error || 'Login failed'));
                loginSubmit.disabled = false;
                loginSubmit.innerHTML = `<span>${t('Sign In')}</span>`;
            }
        } catch (error) {
            Logger.error('Login error:', error);
            showError(loginError, t('Connection error. Please try again.'));
            loginSubmit.disabled = false;
            loginSubmit.innerHTML = `<span>${t('Sign In')}</span>`;
        }
    });
}

function showError(element, message) {
    element.textContent = message;
    element.classList.add('show');

    // Remove animation class after it completes
    setTimeout(() => {
        element.classList.remove('show');
        setTimeout(() => {
            element.classList.add('show');
        }, 50);
    }, 400);
}
