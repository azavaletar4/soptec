import {watch,onBeforeUnmount,type Ref} from 'vue';
/** Success messages expire; financial errors never use this helper. */
export function useFinanceNotice(message:Ref<string>,duration=6500){let timer:ReturnType<typeof setTimeout>|undefined;watch(message,value=>{clearTimeout(timer);if(value)timer=setTimeout(()=>message.value='',duration);});onBeforeUnmount(()=>clearTimeout(timer));}
