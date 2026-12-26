export enum ErrorCode {
    GameIsFinished,
    UncoverNotAllowed,
    WrongSpymasterHint,
    RoomNotFound,
    AgentNotFound,
    DictionaryNotFound,
    NoActiveGame,
    GameNotFinished,
}

/**
 * Human-readable errors for ErrorCode-s. If message is not defined,
 * enum-s property name will be used.
 *
 * @see createGameError 'createGameError' function for details
 */
export const ErrorMessage: Record<number, string> = {
    [ErrorCode.UncoverNotAllowed]: 'Agent is already uncovered or game or move is finished or not yet inited',
    [ErrorCode.GameIsFinished]: 'Game is finished',
    [ErrorCode.RoomNotFound]: 'Room not found',
    [ErrorCode.AgentNotFound]: 'Agent not found',
    [ErrorCode.DictionaryNotFound]: 'Dictionary not found',
    [ErrorCode.NoActiveGame]: 'No active game in the room',
    [ErrorCode.GameNotFinished]: 'Current game is not finished yet',
};