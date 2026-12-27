import { Clipboard } from '@angular/cdk/clipboard';
import { ChangeDetectorRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { PlayerType } from '../../../../../server/src/api/player_type';
import { GameStatus } from '../../../../../server/src/api/game_status';
import { Side } from '../../../../../server/src/model/agent_side';
import { AppRoutingNavigationService } from '../../app-routing-navigation.service';
import { HttpLoadingStatusService } from '../../services/http-loading-status.service';
import { RoomService } from '../../services/room.service';
import { PageBoardComponent } from './page-board.component';

/**
 * Модульные тесты PageBoardComponent — ключевой игровой экран.
 *
 * Компонент инстанцируется напрямую с моками зависимостей (как RoomService в
 * room.service.spec.ts): логика — подписки на roomService (доска, счётчик
 * игроков), бейдж непрочитанного журнала, сценарий «новый раунд»
 * (подтверждение через диалог), адаптивный размер карточек.
 * Шаблоны не рендерятся — это уровень ручной/E2E проверки (16 §16.9).
 */

function makeGame(logLength = 0, overrides: Partial<GameStatus> = {}): GameStatus {
    return <GameStatus>{
        id: 'game1',
        board: Array.from({ length: 25 }, (_, i) =>
            <any>{ index: i, name: `word${i}`, side: Side.UNKNOWN, uncovered: false }),
        move: { hint: '', count: 0, isInited: false, isFinished: false, side: Side.RED },
        redLeft: 8,
        blueLeft: 9,
        isFinished: false,
        log: Array.from({ length: logLength }, (_, i) => <any>{ kind: i }),
        gameInRoom: 1,
        ...overrides
    };
}

describe('PageBoardComponent', () => {
    let game$: BehaviorSubject<any>;
    let playersCount$: BehaviorSubject<number>;
    let paramMap$: BehaviorSubject<any>;

    let navigation: any;
    let snackBar: any;
    let clipboard: any;
    let dialog: any;
    let cd: any;
    let roomService: any;
    let component: PageBoardComponent;

    const DEFAULT_PARAMS = { roomId: 'room1', playerType: String(PlayerType.Spymaster) };

    function createComponent(params: { roomId?: string; playerType?: string } = DEFAULT_PARAMS) {
        paramMap$ = new BehaviorSubject({ get: (key: string) => params[key] });

        navigation = {
            getJoinLink: jasmine.createSpy('getJoinLink').and.returnValue('http://join-link'),
            toRules: jasmine.createSpy('toRules')
        };
        snackBar = { dismiss: jasmine.createSpy('dismiss'), open: jasmine.createSpy('open') };
        clipboard = { copy: jasmine.createSpy('copy') };
        dialog = { open: jasmine.createSpy('dialog.open') };
        cd = { markForCheck: jasmine.createSpy('markForCheck'), detectChanges: jasmine.createSpy('detectChanges') };

        game$ = new BehaviorSubject<any>(undefined);
        playersCount$ = new BehaviorSubject(0);
        roomService = {
            roomId: 'room1',
            game: game$,
            playersCount: playersCount$,
            joinRoom: jasmine.createSpy('joinRoom'),
            uncoverAgent: jasmine.createSpy('uncoverAgent'),
            startNewGame: jasmine.createSpy('startNewGame')
        };

        // inject()-зависимости резолвятся из контекста инъекции тестового
        // модуля; шаблон не рендерится (уровень ручной/E2E проверки)
        TestBed.configureTestingModule({
            providers: [
                { provide: HttpLoadingStatusService, useValue: {} },
                { provide: RoomService, useValue: roomService },
                { provide: AppRoutingNavigationService, useValue: navigation },
                { provide: ActivatedRoute, useValue: { paramMap: paramMap$ } },
                { provide: ChangeDetectorRef, useValue: cd },
                { provide: MatSnackBar, useValue: snackBar },
                { provide: Clipboard, useValue: clipboard },
                { provide: MatDialog, useValue: dialog }
            ]
        });
        component = TestBed.runInInjectionContext(() => new PageBoardComponent());
        return component;
    }

    describe('ngOnInit', () => {
        it('берёт roomId/playerType из маршрута и вызывает joinRoom', () => {
            createComponent({ roomId: 'r42', playerType: String(PlayerType.Regular) });
            component.ngOnInit();

            expect(component.playerType).toBe(PlayerType.Regular);
            expect(roomService.joinRoom).toHaveBeenCalledWith('r42', PlayerType.Regular);
        });

        it('подписывается на game и playersCount', () => {
            createComponent();
            component.ngOnInit();

            const game = makeGame();
            game$.next(game);
            playersCount$.next(3);

            expect(component.game).toBe(game);
            expect(component.playersCount).toBe(3);
        });

        it('после ngOnDestroy подписки отписаны (takeUntil destroy$)', () => {
            createComponent();
            component.ngOnInit();

            const before = component.game;
            component.ngOnDestroy();
            game$.next(makeGame());

            expect(component.game).toBe(before);
            expect(snackBar.dismiss).toHaveBeenCalled();
        });
    });

    describe('бейдж непрочитанного журнала', () => {
        it('рост журнала при закрытой панели увеличивает unreadCount', () => {
            createComponent();
            component.ngOnInit();

            game$.next(makeGame(2));
            expect(component.unreadCount).toBe(2);

            game$.next(makeGame(5));
            expect(component.unreadCount).toBe(5);   // +3 новых
        });

        it('открытие панели обнуляет счётчик; закрытая панель снова накапливает', () => {
            createComponent();
            component.ngOnInit();
            game$.next(makeGame(2));
            expect(component.unreadCount).toBe(2);

            component.openLog();
            expect(component.logOpen).toBe(true);
            expect(component.unreadCount).toBe(0);

            game$.next(makeGame(3));
            expect(component.unreadCount).toBe(0);   // панель открыта — не копим

            component.closeLog();
            expect(component.logOpen).toBe(false);

            game$.next(makeGame(4));
            expect(component.unreadCount).toBe(1);
        });

        it('toggleLog переключает панель', () => {
            createComponent();
            component.ngOnInit();

            component.toggleLog();
            expect(component.logOpen).toBe(true);
            component.toggleLog();
            expect(component.logOpen).toBe(false);
        });
    });

    describe('действия игрока', () => {
        it('onUncoverClick проксирует в roomService.uncoverAgent', () => {
            createComponent();
            component.onUncoverClick(7);
            expect(roomService.uncoverAgent).toHaveBeenCalledWith(7);
        });

        it('onCopyGameLinkClick копирует ссылку комнаты и показывает snackbar', () => {
            createComponent({ roomId: 'room9' });
            roomService.roomId = 'room9';
            component.onCopyGameLinkClick();

            expect(navigation.getJoinLink).toHaveBeenCalledWith('room9');
            expect(clipboard.copy).toHaveBeenCalledWith('http://join-link');
            expect(snackBar.open).toHaveBeenCalled();
        });

        it('onHelpClick ведёт на правила', () => {
            createComponent();
            component.onHelpClick();
            expect(navigation.toRules).toHaveBeenCalled();
        });
    });

    describe('onNewGameClick — новый раунд', () => {
        it('игра завершена — startNewGame сразу, без диалога', () => {
            createComponent();
            component.ngOnInit();
            game$.next(makeGame(0, { isFinished: true }));

            component.onNewGameClick();

            expect(roomService.startNewGame).toHaveBeenCalled();
            expect(dialog.open).not.toHaveBeenCalled();
        });

        it('игра не завершена — диалог подтверждения; ответ 1 запускает раунд', () => {
            createComponent();
            component.ngOnInit();
            game$.next(makeGame(0, { isFinished: false }));
            dialog.open.and.returnValue({ afterClosed: () => of(1) });

            component.onNewGameClick();

            expect(dialog.open).toHaveBeenCalled();
            expect(roomService.startNewGame).toHaveBeenCalled();
        });

        it('игрок отменил диалог — раунд не запускается', () => {
            createComponent();
            component.ngOnInit();
            game$.next(makeGame(0, { isFinished: false }));
            dialog.open.and.returnValue({ afterClosed: () => of(0) });

            component.onNewGameClick();

            expect(roomService.startNewGame).not.toHaveBeenCalled();
        });
    });

    describe('onBoardResized — адаптивный размер карточек', () => {
        it('без boardView — тихий выход', () => {
            createComponent();
            expect(() => component.onBoardResized()).not.toThrow();
            expect(cd.detectChanges).not.toHaveBeenCalled();
        });

        it('вычисляет размер с клампом [10, 26] от ширины контейнера', () => {
            createComponent();
            const setWidth = (width: number) => {
                component.boardView = <any>{ nativeElement: { offsetWidth: width } };
            };

            // (300 - 64) / 5 * 0.1 = 4.72 → клампит до 10
            setWidth(300);
            component.onBoardResized();
            expect(component.cardFontSize).toBe(10);

            // (600 - 64) / 5 * 0.1 = 10.72 → как есть
            setWidth(600);
            component.onBoardResized();
            expect(component.cardFontSize).toBeCloseTo(10.72, 2);

            // (2000 - 64) / 5 * 0.1 = 38.72 → клампит до 26
            setWidth(2000);
            component.onBoardResized();
            expect(component.cardFontSize).toBe(26);

            expect(cd.detectChanges).toHaveBeenCalled();
        });
    });
});