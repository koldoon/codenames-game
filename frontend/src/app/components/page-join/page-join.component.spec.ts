import { Clipboard } from '@angular/cdk/clipboard';
import { Location } from '@angular/common';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute } from '@angular/router';
import { AppRoutingNavigationService } from '../../app-routing-navigation.service';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { PlayerType } from '../../../../../server/src/api/player_type';
import { PageJoinComponent } from './page-join.component';

/**
 * Модульные тесты PageJoinComponent — страница входа в комнату
 * (выбор роли, копирование ссылки, возврат).
 */
describe('PageJoinComponent', () => {
    let navigation: any;
    let snackBar: any;
    let clipboard: any;
    let location: any;
    let component: PageJoinComponent;

    function createComponent(roomId = 'room7') {
        const paramMap$ = new BehaviorSubject({ get: (key: string) => (key === 'roomId' ? roomId : null) });

        navigation = {
            getJoinLink: jasmine.createSpy('getJoinLink').and.returnValue('http://join-link'),
            toRoomBoard: jasmine.createSpy('toRoomBoard').and.returnValue(Promise.resolve())
        };
        snackBar = { open: jasmine.createSpy('open') };
        clipboard = { copy: jasmine.createSpy('copy') };
        location = { back: jasmine.createSpy('back') };

        // inject()-зависимости резолвятся из контекста инъекции тестового
        // модуля; шаблон не рендерится (уровень ручной/E2E проверки)
        TestBed.configureTestingModule({
            providers: [
                { provide: AppRoutingNavigationService, useValue: navigation },
                { provide: ActivatedRoute, useValue: { paramMap: paramMap$ } },
                { provide: MatSnackBar, useValue: snackBar },
                { provide: Location, useValue: location },
                { provide: Clipboard, useValue: clipboard }
            ]
        });
        component = TestBed.runInInjectionContext(() => new PageJoinComponent());
        return component;
    }

    it('ngOnInit берёт roomId из маршрута', () => {
        createComponent('r55');
        component.ngOnInit();
        expect(component.roomId).toBe('r55');
    });

    it('onJoinAsCaptainClick — навигация на доску с ролью капитана', async () => {
        createComponent('r1');
        component.ngOnInit();
        await component.onJoinAsCaptainClick();
        expect(navigation.toRoomBoard).toHaveBeenCalledWith('r1', PlayerType.Spymaster);
    });

    it('onJoinAsTeammateClick — навигация на доску с ролью напарника', async () => {
        createComponent('r2');
        component.ngOnInit();
        await component.onJoinAsTeammateClick();
        expect(navigation.toRoomBoard).toHaveBeenCalledWith('r2', PlayerType.Regular);
    });

    it('onCopyLinkClick — preventDefault, копия ссылки и snackbar', async () => {
        createComponent('r3');
        component.roomId = 'r3';
        const event = { preventDefault: jasmine.createSpy('preventDefault') };

        await component.onCopyLinkClick(<any>event);

        expect(event.preventDefault).toHaveBeenCalled();
        expect(navigation.getJoinLink).toHaveBeenCalledWith('r3');
        expect(clipboard.copy).toHaveBeenCalledWith('http://join-link');
        expect(snackBar.open).toHaveBeenCalled();
    });

    it('onBackClick — location.back()', () => {
        createComponent();
        component.onBackClick();
        expect(location.back).toHaveBeenCalled();
    });
});