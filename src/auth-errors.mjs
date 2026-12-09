export function authError(error){
 if(error?.message?.includes('Cadastro de testes disponível somente para endereços previamente autorizados.'))return 'O cadastro de novas clientes está temporariamente fechado. Fale com a clínica pelo WhatsApp.';
 // Mensagens já em português do envio do código pelo WhatsApp (função availability-email, rota /send-code).
 for(const m of ['Muitos envios agora','Não foi possível enviar o código pelo WhatsApp','Envio de código pelo WhatsApp indisponível'])if(error?.message?.includes(m))return error.message;
 if(error?.message?.includes('Cadastro pelo WhatsApp disponível só para celular do Brasil'))return 'O cadastro pelo WhatsApp é só para celular do Brasil. Confira o DDD e o número ou cadastre-se pelo e-mail.';
 if(error?.message?.includes('Aceite os Termos de uso e o Aviso de privacidade'))return 'Marque que leu e aceita os Termos de uso e o Aviso de privacidade para criar a conta. Se a caixa já estava marcada, atualize a página e tente de novo.';
 switch(error?.code){
  case 'invalid_login_id':return 'Digite o e-mail ou o WhatsApp com DDD que você usou para criar a conta.';
  case 'invalid_mobile':return 'Digite um celular com DDD, por exemplo (19) 98385-1726. O código de confirmação vai para este WhatsApp.';
  case 'phone_not_confirmed':return 'Falta confirmar seu WhatsApp. Peça um novo código.';
  case 'phone_exists':return 'Este WhatsApp já tem conta. Use Entrar ou Recuperar senha.';
  case 'email_exists':case 'user_already_exists':return 'Já existe uma conta com estes dados. Use Entrar ou Recuperar senha.';
  case 'over_sms_send_rate_limit':return 'Muitos códigos enviados agora. Aguarde alguns minutos e tente de novo.';
  case 'sms_send_failed':case 'hook_timeout':case 'hook_timeout_after_retry':case 'unexpected_failure':return 'Não conseguimos enviar o código pelo WhatsApp agora. Tente de novo em alguns minutos ou cadastre-se pelo e-mail.';
  case 'phone_provider_disabled':case 'sms_provider_disabled':return 'O cadastro pelo WhatsApp está indisponível no momento. Use o e-mail.';
  case 'email_not_confirmed':return 'Confirme seu cadastro pelo link enviado ao seu e-mail antes de entrar.';
  case 'mfa_verification_failed':return 'Código do autenticador não conferiu. Use o código atual da conta Clínica Torriceli no aplicativo, com data e hora automáticas no celular.';
  case 'mfa_factor_name_conflict':return 'Já existe uma configuração iniciada. Atualize a página para retomar a validação do autenticador.';
  case 'mfa_factor_not_found':return 'Essa configuração não está mais disponível. Prepare o autenticador novamente.';
  case 'same_password':return 'Essa já é a senha atual. Use Entrar para acessar sua conta, ou escolha uma senha diferente.';
  case 'weak_password':return 'A senha não atende aos requisitos. Use pelo menos 12 caracteres e evite uma senha comum.';
  case 'reauthentication_needed':case 'reauthentication_not_valid':return 'Precisamos renovar a confirmação de segurança. Use Recuperar senha para receber um novo link.';
  case 'otp_expired':case 'refresh_token_not_found':case 'session_not_found':case 'bad_jwt':return 'Este acesso expirou. Use Recuperar senha para receber um novo link.';
  case 'over_request_rate_limit':case 'over_email_send_rate_limit':return 'O serviço limitou as tentativas. Aguarde antes de tentar novamente.';
  case 'captcha_failed':case 'captcha_pending':return 'Não deu para confirmar que você não é um robô. Aguarde a verificação terminar e tente de novo.';
  case 'invalid_credentials':return 'E-mail/WhatsApp ou senha não conferem. Verifique os dados ou use Recuperar senha.';
  default:return error?.name==='AuthSessionMissingError'?'A confirmação do link expirou. Use Recuperar senha para continuar.':'Não foi possível concluir. Confira os dados e tente novamente.';
 }
}
