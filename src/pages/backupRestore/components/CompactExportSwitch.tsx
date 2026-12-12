import { ListItem } from '@/components/ui/ListItem';
import { Switch } from '@/components/ui/Switch';
import { Text } from '@/components/ui/Text';
import { config, useConfig } from '@/core/config';
import { useT } from '@/i18n';

/** 导出区的精简备份开关：即时写入 config，下一次导出生效 */
export function CompactExportSwitch() {
    const t = useT();
    const compact = useConfig('backup.compactExport') ?? false;
    const label = t('backupRestore.export.compact.label');
    const description = t('backupRestore.export.compact.description');
    const toggle = () => config.set('backup.compactExport', !compact);

    return (
        <ListItem
            title={<Text>{label}</Text>}
            subtitle={
                <Text size="sm" color="textSecondary">
                    {description}
                </Text>
            }
            trailing={
                <Switch
                    checked={compact}
                    onChange={next => config.set('backup.compactExport', next)}
                    dense
                    accessibilityLabel={label}
                />
            }
            trailingInline
            onPress={toggle}
            accessibilityChecked={compact}
            accessibilityLabel={label}
            accessibilityHint={description}
        />
    );
}
