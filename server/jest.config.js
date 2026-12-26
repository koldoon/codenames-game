module.exports = {
    preset: 'ts-jest',
    testEnvironment: 'node',
    verbose: true,
    testMatch: ['<rootDir>/test/**/*.test.ts'],
    // Интеграционные тесты поднимают настоящий http+socket.io сервер
    // на эфемерном порту — таймаут по умолчанию (5s) для них тесен
    testTimeout: 20000,
};