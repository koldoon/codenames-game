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

        component = new PageJoinComponent(
            <any>navigation,
            <any>{ paramMap: paramMap$ },
            <any>snackBar,
            <any>location,
            <any>clipboard);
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