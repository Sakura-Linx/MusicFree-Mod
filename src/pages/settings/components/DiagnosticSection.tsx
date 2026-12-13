import { useNavigation } from '@react-navigation/native';

import { Section } from '@/components/ui/Section';
import { useT } from '@/i18n';

import { ActionRow } from './SettingRows';

/**
 * 诊断分区：故障排查入口，不是日常设置
 * 错误日志仍由 core 记录，页面本身挂在这里
 */
export function DiagnosticSection() {
    const t = useT();
    const navigation = useNavigation();
    return (
        <Section title={t('settings.diagnostic.section')}>
            <ActionRow
                label={t('errorLog.entry')}
                description={t('settings.diagnostic.errorLogHint')}
                onPress={() => navigation.navigate('ErrorLog')}
            />
        </Section>
    );
}
