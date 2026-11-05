import { Text } from '@react-email/components';
import { m } from '@/locale/paraglide/messages';
import EmailButton from '../components/email-button';
import EmailLayout from '../components/email-layout';

const en = { locale: 'en' as const };

export default function DeleteAccount({
  url,
  name,
}: {
  url: string;
  name: string;
}) {
  return (
    <EmailLayout>
      <Text>
        {m.mail_verify_email_greeting(undefined, en)} {name}.
      </Text>
      <Text>{m.mail_delete_account_body(undefined, en)}</Text>
      <EmailButton href={url}>
        {m.mail_delete_account_button(undefined, en)}
      </EmailButton>
    </EmailLayout>
  );
}
