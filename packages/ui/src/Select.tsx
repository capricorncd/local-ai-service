import type {ComponentPropsWithRef} from 'react';
import './Select.css';

/** Native selection, keyboard and form behavior with a shared arrow inset. */
export function Select({className='',...props}:ComponentPropsWithRef<'select'>){
 return <select {...props} className={['ui-select',className].filter(Boolean).join(' ')}/>;
}
